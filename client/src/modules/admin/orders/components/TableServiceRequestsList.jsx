import { Component, useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Inbox } from "lucide-react";
import ServiceCard from "./ServiceCard";

// TSV-C04: Reuse a single AudioContext instance to prevent hardware resource leaks
let sharedAudioCtx = null;

// Web Audio synthesizer for chime alert without external assets (TBL-S14)
function playChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx) sharedAudioCtx = new AudioCtx();
    if (sharedAudioCtx.state === "suspended") void sharedAudioCtx.resume();
    const ctx = sharedAudioCtx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15); // A5
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch {
    // Audio autoplay restrictions ignored gracefully
  }
}

// TSV-C05: Timer Multiplexing - Single shared wall-clock time hook instead of per-card setInterval
function useSharedNow(enabled, intervalMs = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!enabled) return;
    const interval = setInterval(() => {
      setNow(Date.now());
    }, intervalMs);
    return () => clearInterval(interval);
  }, [enabled, intervalMs]);
  return now;
}

// TSV-S15: Isolate corrupted service card documents to prevent WSOD
class ServiceCardErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <article className="service-card service-card--urgent" dir="rtl">
          <div className="service-info">
            <span className="service-type">تعذر عرض هذا الطلب</span>
            <span className="service-table">يرجى تحديث الصفحة أو مراجعة السجل</span>
          </div>
        </article>
      );
    }
    return this.props.children;
  }
}

export default function TableServiceRequestsList({
  title,
  services,
  finished = false,
  pendingId,
  onStatusChange,
  onCancel
}) {
  const navigate = useNavigate();
  // Single ticker for the whole list of cards (TSV-C05)
  const sharedNow = useSharedNow(!finished);

  // TSV-D17: Play audio alert only for newly arrived OPEN service IDs (no infinite loop)
  const alertedIdsRef = useRef(new Set());
  useEffect(() => {
    if (finished) return;
    const newOpen = services.filter((s) => s.status === "OPEN" && !alertedIdsRef.current.has(s.id));
    if (newOpen.length > 0) {
      newOpen.forEach((s) => alertedIdsRef.current.add(s.id));
      playChime();
    }
  }, [services, finished]);

  const transferToSales = useCallback((service) => {
    const items = Array.isArray(service.order?.items) ? service.order.items : [];
    if (!service.tableId || !items.length) return;
    navigate(`/admin/orders/sales/table/${service.tableId}`, {
      state: { prefillItems: items, fromServiceId: service.id, fromServiceVersion: service.version }
    });
  }, [navigate]);


  return (
    <section className="services-section" dir="rtl">
      <h3>
        {title} ({services.length})
      </h3>
      <div className="services-list">
        {services.length ? (
          services.map((service) => (
            <ServiceCardErrorBoundary key={service.id}>
              <ServiceCard
                service={service}
                finished={finished}
                pendingId={pendingId}
                sharedNow={sharedNow}
                onStatusChange={onStatusChange}
                onCancel={onCancel}
                onTransfer={transferToSales}
              />
            </ServiceCardErrorBoundary>
          ))
        ) : (
          <div className="empty-msg">
            <Inbox size={32} />
            <strong>لا توجد نداءات معلقة حالياً</strong>
            <span>ستظهر نداءات الطاولات وطلبات الحساب هنا فور إرسالها من الزبائن</span>
          </div>
        )}
      </div>
    </section>
  );
}
