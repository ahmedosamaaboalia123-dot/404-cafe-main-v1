import { ConciergeBell, Droplets, ReceiptText, PartyPopper, TriangleAlert } from "lucide-react";
import { SERVICE_TYPE_META } from "../constants/serviceTypes";

const icons = {
  CALL_WAITER: ConciergeBell,
  WATER_REQUEST: Droplets,
  PARTY_SURPRISE: PartyPopper,
  BILL_REQUEST: ReceiptText,
  REPORT_PROBLEM: TriangleAlert,
};

// TSV-F04: `disabledTypes` lets the page proactively disable unavailable services.
export default function TableWaiterServicesGrid({ pendingType, onRequest, disabledTypes = [] }) {
  return (
    <div className="waiter-services-grid">
      {Object.entries(SERVICE_TYPE_META).map(([type, { title, text }]) => {
        const Icon = icons[type];
        const unavailable = disabledTypes.includes(type);
        return (
          <button
            key={type}
            disabled={Boolean(pendingType) || unavailable}
            onClick={() => onRequest(type, title)}
          >
            <Icon />
            <strong>{pendingType === type ? "جاري الإرسال..." : title}</strong>
            <span>{unavailable && type === "BILL_REQUEST" ? "لا يوجد طلب نشط على الطاولة" : text}</span>
          </button>
        );
      })}
    </div>
  );
}
