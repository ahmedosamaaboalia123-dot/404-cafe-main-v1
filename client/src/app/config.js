export const appConfig = {

    appName:"404 Coffee",


    apiBaseUrl:
        (typeof import.meta !== "undefined" && import.meta.env?.VITE_API_BASE_URL) 
        ||
        "/api",


    tokenKey:"access_token",


    refreshTokenKey:"refresh_token",


    timezone: (typeof import.meta !== "undefined" && import.meta.env?.VITE_TIMEZONE) || "Africa/Cairo"

};

export default appConfig;
