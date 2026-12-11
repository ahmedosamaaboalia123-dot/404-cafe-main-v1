import axios from "axios";


import { appConfig } from "@/app/config";
import { useAuthStore } from "@/store/authStore";
import { refreshV1AccessTokenOnce } from "@/api/v1Client";
import { getOperationPrincipalEpoch, setOperationPrincipal } from "@/api/idempotency";
import { wireProtectedTransport } from "@/api/protectedTransport";
import { browserSession, sessionChanged } from "@/modules/auth/services/browserSession";



const apiClient = axios.create({


    baseURL: appConfig.apiBaseUrl,


    timeout:30000,


    headers:{


        "Content-Type":"application/json"


    }


});



// Transient network blips (slow mobile data, single dropped request) must not
// stick the global banner: only signal outage after consecutive failures.
let consecutiveNetworkFailures = 0;
const NETWORK_FAILURE_THRESHOLD = 2;

const signalAvailable = () => {
    consecutiveNetworkFailures = 0;
    if(typeof window !== "undefined") window.dispatchEvent(new CustomEvent("api-availability",{detail:{available:true}}));
};

const signalUnavailable = () => {
    consecutiveNetworkFailures += 1;
    if(typeof window !== "undefined" && consecutiveNetworkFailures >= NETWORK_FAILURE_THRESHOLD) window.dispatchEvent(new CustomEvent("api-availability",{detail:{available:false}}));
};

// Legacy endpoints do not all implement the V1 idempotency contract.
const canAutoRetry = (config) => Boolean(config && !config._networkRetried &&
    !config.signal?.aborted && ["get", "head", "options"].includes(String(config.method || "get").toLowerCase()));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const sharedRefresh = failedToken => refreshV1AccessTokenOnce(failedToken);

// Request Interceptor

apiClient.interceptors.request.use(


(config)=>{


    const employee = useAuthStore.getState()?.employee;
    if (employee?.id || employee?._id) setOperationPrincipal(String(employee.id || employee._id));
    const token = browserSession.token();



    const publicRequest = Boolean(config.skipAdminAuth || config._publicRequest) || /\/(?:v1\/)?(?:public-orders|table-experience|table-sessions|customer-access-sessions|customer\/orders)(?:\/|$)/.test(String(config.url || "")) &&
      (String(config.url || "").includes("table-experience") || String(config.url || "").includes("public-orders") || Boolean(config.headers?.["X-Table-Token"]) || String(config.url || "").includes("customer-access-sessions") || String(config.url || "").includes("customer/orders"));
    if (!publicRequest && config._principalEpoch !== undefined && config._principalEpoch !== getOperationPrincipalEpoch()) {
        return Promise.reject(new Error("SESSION_CHANGED"));
    }
    config._principalEpoch = getOperationPrincipalEpoch();
    config._publicRequest = publicRequest;
    if (!publicRequest && config._browserMarker !== undefined && config._browserMarker !== browserSession.marker()) throw sessionChanged();
    if (!publicRequest && browserSession.marker() && !browserSession.current()) throw sessionChanged();
    if (!publicRequest) config._browserMarker = browserSession.marker();
    if (publicRequest) { config.skipAdminAuth = true;
        if (typeof config.headers?.delete === "function") config.headers.delete("Authorization");
        else if (config.headers) { delete config.headers.Authorization; delete config.headers.authorization; }
    } else if(token){
        if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(String(config.url ?? "")) || (config.baseURL && config.baseURL !== appConfig.apiBaseUrl)) throw sessionChanged();


        config.headers.Authorization =
        `Bearer ${token}`;
    } else if(config.headers) { if(typeof config.headers.delete==="function")config.headers.delete("Authorization");else {delete config.headers.Authorization;delete config.headers.authorization;} }



    return wireProtectedTransport(config, { client: apiClient, axiosModule: axios, legacy: true });


},


(error)=>{


    return Promise.reject(error);


}

);





// Response Interceptor

apiClient.interceptors.response.use(


(response)=>{

    if (!response.config?._publicRequest && ((response.config?._principalEpoch!==undefined && response.config._principalEpoch!==getOperationPrincipalEpoch()) || (response.config?._browserMarker!==undefined && (response.config._browserMarker!==browserSession.marker() || (browserSession.marker()&&!browserSession.current()))))) return Promise.reject(sessionChanged());
    signalAvailable();


    return response.data;


},


(error)=>{

    if (!error.config?._publicRequest && ((error.config?._principalEpoch!==undefined && error.config._principalEpoch!==getOperationPrincipalEpoch()) || (error.config?._browserMarker!==undefined && (error.config._browserMarker!==browserSession.marker() || (browserSession.marker()&&!browserSession.current()))))) return Promise.reject(sessionChanged());
    const noResponse = !error.response;
    const unavailable = noResponse || error.response?.status === 503;

    if(typeof window !== "undefined" && unavailable){
        signalUnavailable();
    } else if(typeof window !== "undefined") {
        signalAvailable();
    }

    // Silent retry for server cold-start 503 (e.g. LiteSpeed waking Node after idle).
    const isColdStart503 =
        error.response?.status === 503 &&
        (error.response?.data?.status === "starting" || !error.response?.data?.error?.code);
    if(isColdStart503 && canAutoRetry(error.config) && (error.config._coldStartRetries || 0) < 2){
        error.config._coldStartRetries = (error.config._coldStartRetries || 0) + 1;
        return sleep(1200).then(() => apiClient(error.config));
    }

    // One silent retry for transient network drops before surfacing the error.
    if(noResponse && canAutoRetry(error.config)){
        error.config._networkRetried = true;
        return sleep(800).then(() => apiClient(error.config));
    }


    const originalRequest = error.config;
    const isAuthRequest = originalRequest?.url?.includes("/auth/login") || originalRequest?.url?.includes("/auth/refresh");
    const isGuestRequest = Boolean(
        originalRequest?._publicRequest ||
        originalRequest?.headers?.["X-Table-Token"] ||
        originalRequest?.headers?.["x-table-token"] ||
        originalRequest?.url?.includes("/table-experience/")
    );

    // Session lifecycle is owned by v1Client: refresh through the shared
    // single-flight (safe with refresh rotation) and never wipe stored
    // tokens from this legacy client, so a stale parallel request cannot
    // burn the rotated refresh token or log a valid session out.
    if(error.response?.status === 401 && canAutoRetry(originalRequest) && !isAuthRequest && !isGuestRequest && !originalRequest?.skipAdminAuth && browserSession.current() && !originalRequest?._retry){
        originalRequest._retry = true;

        const failed = String(originalRequest.headers?.Authorization ?? originalRequest.headers?.authorization ?? "").replace(/^Bearer /,"");
        return sharedRefresh(failed || null)
            .then((accessToken) => {
                if (originalRequest._principalEpoch !== getOperationPrincipalEpoch() || originalRequest._browserMarker !== browserSession.marker() || !browserSession.current()) throw sessionChanged();
                originalRequest.headers.Authorization = `Bearer ${accessToken}`;
                return apiClient(originalRequest);
            })
            .catch((refreshError) => {
                return Promise.reject(refreshError);
            });
    }

    return Promise.reject(error);


}

);



export default apiClient;
