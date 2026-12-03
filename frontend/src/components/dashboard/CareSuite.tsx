import { BarChart3, ChevronRight, Compass, HeartPulse, QrCode, ShieldAlert, Utensils, type LucideIcon } from "lucide-react";
import { useNavigate } from "react-router-dom";

const TOOLS: {
  id?: string;
  path: string;
  icon: LucideIcon;
  iconClass: string;
  title: string;
  text: string;
  cta: string;
}[] = [
  {
    path: "/pcos",
    icon: HeartPulse,
    iconClass: "bg-lavender-100 text-primary group-hover:bg-primary group-hover:text-onbrand",
    title: "PCOS Screening",
    text: "Explainable AI biomarker risk prediction.",
    cta: "Screen now",
  },
  {
    path: "/ppd",
    icon: ShieldAlert,
    iconClass: "bg-purple-100 text-purple-700 group-hover:bg-purple-600 group-hover:text-white",
    title: "PPD Detection",
    text: "EPDS score and sentiment analysis.",
    cta: "Take assessment",
  },
  {
    path: "/carecircle",
    icon: QrCode,
    iconClass: "bg-emerald-100 text-emerald-700 group-hover:bg-emerald-600 group-hover:text-white",
    title: "CareCircle QR",
    text: "Zero-data QR consent vault.",
    cta: "Manage vault",
  },
  {
    path: "/nutrition",
    icon: Utensils,
    iconClass: "bg-warning/15 text-orange-700 group-hover:bg-warning/25",
    title: "Nutrition & Water",
    text: "Cultural diets & 8-cup hydration.",
    cta: "Open guide",
  },
  {
    path: "/reports",
    icon: BarChart3,
    iconClass: "bg-lavender-100 text-primary group-hover:bg-primary group-hover:text-onbrand",
    title: "Reports Zone",
    text: "Printable PDF & CSV export.",
    cta: "View reports",
  },
  {
    id: "mother-dashboard-herreach-card",
    path: "/herreach",
    icon: Compass,
    iconClass: "bg-lavender-100 text-primary group-hover:bg-primary group-hover:text-onbrand",
    title: "HerReach Discovery",
    text: "Smart nearby facilities & care finder.",
    cta: "Find facilities",
  },
];

/** Quick actions: the mother's care tools. */
export function CareSuite() {
  const navigate = useNavigate();
  return (
    <section aria-labelledby="care-suite-title">
      <div className="mb-4">
        <h2 id="care-suite-title" className="text-lg font-black text-ink">
          Care Suite & Tools
        </h2>
        <p className="text-xs text-muted">Comprehensive AI health tools designed for antenatal, postpartum, and gynecological wellbeing.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {TOOLS.map((tool) => (
          <button
            key={tool.path}
            id={tool.id}
            type="button"
            onClick={() => navigate(tool.path)}
            className="group rounded-2xl border border-lavender-100 bg-surface/90 p-4 text-left transition-all hover:-translate-y-1 hover:border-primary/40 hover:shadow-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span className={`flex h-11 w-11 items-center justify-center rounded-2xl transition ${tool.iconClass}`}>
              <tool.icon className="h-5 w-5" />
            </span>
            <span className="mt-3 block text-xs font-black text-ink">{tool.title}</span>
            <span className="mt-1 block text-[11px] leading-4 text-muted">{tool.text}</span>
            <span className="mt-2.5 inline-flex items-center text-[10px] font-bold text-primary group-hover:underline">
              {tool.cta} <ChevronRight className="ml-0.5 h-3 w-3" />
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
