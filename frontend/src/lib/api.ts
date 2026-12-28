import { tr } from "@/i18n/tr";
import type { CheckinTopic } from "@/i18n/types";
const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000/api/v1";

export type UserRole = "mother" | "caregiver" | "doctor" | "admin";

export type User = {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  role: UserRole;
  preferred_language: string;
  is_verified: boolean;
  is_active: boolean;
  custom_id?: string | null;
  medical_license?: string | null;
  assigned_doctor_id?: string | null;
  assigned_mother_id?: string | null;
  age?: number | null;
  specialization?: string | null;
  qualifications?: string | null;
  experience_years?: number | null;
  hospital_clinic?: string | null;
  relationship_label?: string | null;
};

export type LoginIdentifiers = {
  doctor_id?: string;
  medical_license?: string;
  mother_id?: string;
};

export type RegisterPayload = {
  email: string;
  name: string;
  password: string;
  confirm_password?: string;
  phone?: string;
  role?: string;
  preferred_language?: string;
  age?: number;
  doctor_id?: string;
  medical_license?: string;
  mother_id?: string;
};

export type ConversationKind = "care_team" | "mother_doctor" | "mother_caregiver";
export type ConversationMember = { id: string; name: string; role: UserRole };
export type Conversation = {
  id: string;
  kind: ConversationKind;
  mother_id: string;
  mother_name: string | null;
  doctor_id: string | null;
  doctor_name: string | null;
  caregiver_id: string | null;
  caregiver_name: string | null;
  members: ConversationMember[];
  unread_count: number;
  last_message: { body: string; created_at: string; sender_id: string } | null;
};
export type DirectMessage = {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  sender_name: string | null;
  sender_role: UserRole | null;
  body: string;
  created_at: string;
  is_mine: boolean;
};

export type TokenPair = { access_token: string; refresh_token: string; token_type: string };
export type AdminUserUpdatePayload = Partial<
  Pick<User, "name" | "phone" | "preferred_language" | "role" | "is_active" | "is_verified">
>;
export type Mood = { id: string; mood: "happy" | "sad" | "anxious" | "tired" | "angry"; note: string | null; created_at: string };
export type Symptom = { id: string; fatigue: boolean; headache: boolean; sleep_issue: boolean; anxiety: boolean; cramps: boolean; created_at: string };
/** Entries fetched at a time. */
export const JOURNAL_PAGE = 50;
export type Journal = { id: string; title: string; content: string; created_at: string };
export type Cycle = { id: string; last_period_date: string; cycle_length: number; next_period_prediction: string; created_at: string };
export type CyclePrediction = Cycle & { ovulation_prediction: string; fertility_window_start: string; fertility_window_end: string };
export type PCOSPrediction = {
  id: string;
  risk_level: string;
  probability: number;
  recommendations: string;
  /** Top SHAP contributions; null for screenings made before explanations were saved. */
  top_factors?: Array<{ feature: string; value: number; shap_value: number }> | null;
  created_at: string;
};
export type PCOSPredictPayload = {
  age: number;
  bmi: number;
  cycle: 2 | 4;
  cycle_length: number;
  weight_gain: boolean;
  hair_growth: boolean;
  skin_darkening: boolean;
  hair_loss: boolean;
  pimples: boolean;
};
export type PPDAssessment = { id: string; epds_score: number; sentiment: string; risk_level: string; created_at: string };
export type ChatSource = {
  id: string;
  title: string;
  kind?: "medical_corpus" | "internal_knowledge" | string;
  page?: string | number | null;
  section?: string | null;
  publisher?: string | null;
  publication_date?: string | null;
  source?: string | null;
  excerpt?: string | null;
};
export type ChatSessionSummary = {
  id: string;
  role: "mother" | "caregiver" | "doctor" | string;
  title: string;
  patient_id?: string | null;
  created_at: string;
  last_message_at?: string | null;
  message_count: number;
  preview: string;
};
export type ChatMessage = {
  id: string;
  session_id?: string | null;
  message: string;
  response: string;
  language: string;
  created_at: string;
  sources?: ChatSource[];
};
export type CaregiverChatSource = ChatSource;
export type CaregiverChatResponse = {
  id: string;
  session_id?: string | null;
  message: string;
  response: string;
  language: string;
  sources: ChatSource[];
  clinical_disclaimer: string;
  has_maternal_data: boolean;
  maternal_consent_status?: string | null;
  created_at: string;
};
export type DoctorChatSource = ChatSource;
export type DoctorChatResponse = {
  id: string;
  session_id?: string | null;
  message: string;
  response: string;
  language: string;
  patient_id?: string | null;
  patient_name?: string | null;
  patient_scope_applied?: boolean;
  has_patient_data?: boolean;
  sources: ChatSource[];
  clinical_disclaimer: string;
  created_at: string;
};
export type CaregiverContent = { id: string; title: string; description: string; video_url: string | null; category: string; created_at: string };
export type Alert = { id: string; user_id: string; message: string; sent_status: string; sent_at: string | null };
export type DashboardStats = { today_mood: Mood | null; symptoms: Symptom | null; cycle_prediction: string | null; pcos_risk: string | null; ppd_status: string | null };
export type WellnessInsight = { category: string; severity: string; message: string };

export type Profile = {
  id: string;
  user_id?: string;
  name?: string;
  email?: string;
  phone?: string | null;
  role?: string;
  preferred_language?: string;
  custom_id?: string | null;
  is_verified?: boolean;
  age?: number | null;
  // Mother fields
  weight?: number | null;
  height?: number | null;
  blood_group?: string | null;
  pregnancy_status?: string | null;
  delivery_date?: string | null;
  emergency_contact?: string | null;
  district?: string | null;
  village?: string | null;
  assigned_doctor_id?: string | null;
  assigned_doctors?: { id: string; name: string; custom_id: string | null }[];
  // Doctor fields
  medical_license?: string | null;
  specialization?: string | null;
  qualifications?: string | null;
  experience_years?: number | null;
  hospital_clinic?: string | null;
  // Caregiver fields
  caregiver_id?: string | null;
  assigned_mother_id?: string | null;
  linked_mother?: { id: string; name: string; custom_id: string | null } | null;
  caregiver_status?: string | null;
  relationship_label?: string | null;
  created_at?: string;
};

export type ReportItem = {
  id: string;
  type: string;
  title: string;
  date: string;
  iso_date: string;
  risk_level: string;
  score: string;
  recommendations?: string;
  sentiment?: string;
  status: string;
};

export type NutritionPlanItem = {
  category: string;
  phase: string;
  meal_type: string;
  title: string;
  description: string;
  local_foods: string;
  key_nutrients: string;
  is_affordable_local: boolean;
};

export type NutritionSuggestion = {
  key: string;
  name: string;
  meal_type: string;
  portion: string;
  reason: string;
  ingredients: string[];
  preparation_instructions: string[];
  preparation_minutes: number;
  substitutions: string[];
  contexts: string[];
};

export type NutritionMeal = {
  name: string;
  meal_type: string;
  ingredients: string[];
  serving_size: string | null;
  preparation_instructions: string[];
  preparation_minutes: number | null;
  substitutions: string[];
  nutrition_facts: string[];
  nutrition_source: string | null;
};

export type NutritionDraftPayload = {
  title: string;
  applicable_context: string[];
  meals: NutritionMeal[];
  preparation_guidance?: string | null;
  clinician_note?: string | null;
};

export type NutritionPreferences = {
  dietary_preferences: string[];
  dietary_restrictions: string[];
  allergies: string[];
  breastfeeding: boolean | null;
};

export type NutritionContext = {
  pregnancy_stage: string | null;
  postpartum: boolean;
  breastfeeding: boolean | null;
  pcos_screening_recorded: boolean;
  ppd_screening_recorded: boolean;
};

export type NutritionCarePlan = {
  id: string;
  title: string;
  applicable_context: string[];
  meals: NutritionMeal[];
  preparation_guidance: string | null;
  clinician_note: string | null;
  source: "general" | "ai_generated" | "doctor_authored" | "doctor_reviewed";
  status: "draft" | "active" | "archived";
  version: number;
  created_at?: string | null;
  reviewed_at: string | null;
  archived_at?: string | null;
};

export type MotherNutritionData = {
  context: NutritionContext;
  context_guidance: string[];
  preferences: NutritionPreferences;
  suggestions: NutritionSuggestion[];
  interactions: Record<string, { completed: boolean; saved: boolean }>;
  active_plan: NutritionCarePlan | null;
  disclaimer: string;
};

export type CaregiverNutritionData = {
  mother_name: string;
  context: NutritionContext;
  context_guidance: string[];
  preferences: NutritionPreferences;
  general_suggestions: NutritionSuggestion[];
  active_plan: NutritionCarePlan | null;
  disclaimer: string;
};

export type DoctorNutritionData = {
  patient: {
    id: string;
    name: string;
    age: number | null;
    pregnancy_stage: string | null;
    postpartum: boolean;
    breastfeeding: boolean | null;
    pcos_screening: string | null;
    ppd_screening: string | null;
    dietary_preferences: string[];
    dietary_restrictions: string[];
    allergies: string[];
  };
  plans: NutritionCarePlan[];
  can_assign: boolean;
  disclaimer: string;
};

export type NutritionGuidelineCategory = "pregnancy" | "postpartum" | "pcos";

export type HealthMythItem = {
  id: string;
  category: string;
  myth: string;
  fact: string;
  verification_source: string;
};

export type CareCircleRequestItem = {
  id: string;
  requester_name: string;
  requester_email: string;
  requester_role: string;
  relationship_label: string;
  status: string;
  share_emergency: boolean;
  share_risk_category: boolean;
  share_wellness_summary: boolean;
  share_nutrition: boolean;
  share_chat_history: boolean;
  /** Not shown on the mother's page; sent back unchanged when she edits the other scopes. */
  share_doctor_notes?: boolean;
  requested_at: string;
  responded_at: string | null;
  revoked_at: string | null;
};

/** Consent scopes stored on a CareCircle connection (all default to off on the backend). */
export type CareCircleScopes = {
  share_emergency?: boolean;
  share_risk_category?: boolean;
  share_wellness_summary?: boolean;
  share_nutrition?: boolean;
  share_chat_history?: boolean;
  share_doctor_notes?: boolean;
};

export type CareAlertType = "urgent_medical" | "self_harm" | "high_depression";

export type CareAlert = {
  id: string;
  alert_type: CareAlertType;
  created_at: string;
  last_triggered_at: string;
  trigger_count: number;
  mother_id: string;
  mother_name: string;
  recipient_role: "doctor" | "caregiver" | "mother" | "admin";
  /** No doctor or consented caregiver could be notified, so admins follow up. */
  unassigned: boolean;
  delivered_at: string | null;
  opened_at: string | null;
  acknowledged_at: string | null;
  events: CareAlertEvent[];
};

/** One emergency trigger. Never carries the message text. */
export type CareAlertEvent = { id: string; source: "chat" | "epds" | "checkin" | "journal"; created_at: string };

export type CheckinDay = { date: string; topic: CheckinTopic | null; score: number | null };

export type CheckinToday = {
  date: string;
  topic: CheckinTopic;
  status: "pending" | "answered" | "skipped";
  score: number | null;
  note: string | null;
  week: CheckinDay[];
  suggest_epds: boolean;
  /** Source of the tip; the tip text itself is translated in the app. */
  tip: { topic: CheckinTopic; title: string; publisher: string; page: number | null } | null;
  /** The approved emergency template, when the safety gate found the answer urgent. */
  emergency_message: string | null;
};

export type CheckinTrendNotice = {
  id: string;
  mother_id: string;
  mother_name: string;
  reason: "low_streak" | "low_average";
  created_at: string;
  opened_at: string | null;
};

export type PatientCheckins = {
  days: Array<CheckinDay & { note: string | null }>;
  days_missed: number;
  answered: number;
  low_trend: "low_streak" | "low_average" | null;
  notes_shared: boolean;
};

export type CareAlertList = { alerts: CareAlert[]; unread_count: number; sound_enabled: boolean };

export type CareCircleConnectionItem = {
  access_id: string;
  mother_id: string;
  mother_name: string;
  relationship_label: string;
  permissions: Record<string, boolean> & { nutrition?: boolean };
};

/** An article in a requested language: a stored machine translation, or the English original as a fallback (E1). */
export type ArticleTranslation = {
  resource_id: string;
  requested_language: string;
  language: string;
  title: string;
  description: string;
  article_content: string | null;
  machine_translated: boolean;
  source_language: string;
};

export interface EducationalResource {
  id: string;
  title: string;
  description: string;
  content_type: "video" | "article";
  language?: string;
  series_name?: string | null;
  is_verified?: boolean;
  category: string;
  video_url?: string | null;
  thumbnail_url?: string | null;
  duration_seconds?: number | null;
  file_size_bytes?: number | null;
  article_content?: string | null;
  author_publisher?: string | null;
  review_date?: string | null;
  sources_json?: string | null;
  is_downloadable: boolean;
  is_published: boolean;
  created_at: string;
}

export interface EducationCategories {
  video_categories: string[];
  article_categories: string[];
}

export type DoctorPatientItem = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  preferred_language: string;
  age: number | null;
  pregnancy_status: string | null;
  delivery_date: string | null;
  blood_group: string | null;
  emergency_contact: string | null;
  latest_pcos_risk: string;
  latest_ppd_risk: string;
  created_at: string | null;
};

export type FacilityItem = {
  id: string;
  name: string;
  facility_type: string;
  address: string;
  lat: number | null;
  lng: number | null;
  distance_km: number | null;
  contact_number: string | null;
  opening_hours: string | null;
  directions_url: string;
  rating: number | null;
  user_ratings_total: number | null;
  is_emergency: boolean;
};

export type OfficialHelpline = {
  title: string;
  number: string;
  description: string;
  category: string;
};

export type FacilitySearchResponse = {
  is_live_provider: boolean;
  provider_status: string;
  provider_name: string;
  total_found: number;
  query: string | null;
  category: string | null;
  location_searched: string | null;
  external_search_url: string;
  facilities: FacilityItem[];
  official_helplines: OfficialHelpline[];
};

export type ConcernRecommendation = {
  concern_key: string;
  concern_title: string;
  detected_assessment_basis: string | null;
  suggested_facility_types: string[];
  recommended_category: string;
  clinical_safety_notice: string;
};

export type HerReachRecommendationsResponse = {
  user_role: string;
  has_pcos_data: boolean;
  has_ppd_data: boolean;
  has_pregnancy_data: boolean;
  clinical_disclaimer: string;
  recommendations: ConcernRecommendation[];
  available_categories: string[];
};

let accessToken = sessionStorage.getItem("nurtureher_access_token");
let refreshToken = sessionStorage.getItem("nurtureher_refresh_token");

export function setTokens(tokens: TokenPair | null) {
  accessToken = tokens?.access_token ?? null;
  refreshToken = tokens?.refresh_token ?? null;
  if (tokens) {
    sessionStorage.setItem("nurtureher_access_token", tokens.access_token);
    sessionStorage.setItem("nurtureher_refresh_token", tokens.refresh_token);
  } else {
    sessionStorage.removeItem("nurtureher_access_token");
    sessionStorage.removeItem("nurtureher_refresh_token");
  }
}

export function hasTokens(): boolean {
  return Boolean(
    accessToken ||
    refreshToken ||
    (typeof sessionStorage !== "undefined" &&
      (sessionStorage.getItem("nurtureher_access_token") ||
        sessionStorage.getItem("nurtureher_refresh_token")))
  );
}

function parseApiErrorMessage(detail: unknown, fallback: string): string {
  if (typeof detail === "string" && detail.trim()) {
    return detail;
  }
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && "msg" in item && typeof (item as { msg: unknown }).msg === "string") {
          return (item as { msg: string }).msg;
        }
        return JSON.stringify(item);
      })
      .filter(Boolean);
    if (messages.length > 0) {
      return messages.join(", ");
    }
  }
  if (detail && typeof detail === "object") {
    if ("message" in detail && typeof (detail as { message: unknown }).message === "string") {
      return (detail as { message: string }).message;
    }
    return JSON.stringify(detail);
  }
  return fallback;
}

async function request<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (response.status === 401 && retry && refreshToken) {
    try {
      const tokens = await request<TokenPair>("/auth/refresh", { method: "POST", body: JSON.stringify({ refresh_token: refreshToken }) }, false);
      setTokens(tokens);
      return request<T>(path, init, false);
    } catch {
      setTokens(null);
    }
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const message = parseApiErrorMessage(body?.detail, response.statusText || tr("Request failed"));
    throw new Error(message);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const api = {
  login: (
    email: string,
    password: string,
    portal?: UserRole,
    identifiers?: LoginIdentifiers,
  ) =>
    request<TokenPair>("/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email,
        password,
        ...(portal ? { portal } : {}),
        ...(identifiers?.doctor_id ? { doctor_id: identifiers.doctor_id } : {}),
        ...(identifiers?.medical_license ? { medical_license: identifiers.medical_license } : {}),
        ...(identifiers?.mother_id ? { mother_id: identifiers.mother_id } : {}),
      }),
    }),
  adminLogin: (email: string, password: string) =>
    request<TokenPair>("/auth/admin/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  register: (payload: RegisterPayload) =>
    request<User>("/auth/register", { method: "POST", body: JSON.stringify(payload) }),
  forgotPassword: (email: string) =>
    request<{ message: string; reset_token?: string | null }>("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),
  resetPassword: (token: string, new_password: string) =>
    request<{ message: string }>("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ token, new_password }),
    }),
  me: () => request<User>("/auth/me"),
  logout: () => request<void>("/auth/logout", { method: "POST", body: JSON.stringify({ refresh_token: refreshToken }) }),

  // Wellness & Health Profile
  dashboard: () => request<DashboardStats>("/wellness/dashboard"),
  analytics: () => request<Record<string, unknown>>("/wellness/analytics"),
  insights: () => request<{ insights: WellnessInsight[] }>("/wellness/insights"),
  profile: () => request<Profile>("/wellness/profile"),
  updateProfile: (payload: Partial<Profile>) => request<Profile>("/wellness/profile", { method: "PUT", body: JSON.stringify(payload) }),
  reports: () => request<{ count: number; reports: ReportItem[]; disclaimer: string }>("/wellness/reports"),

  // Moods & Symptoms & Journal
  moods: (limit = 50) => request<Mood[]>(`/wellness/mood?limit=${limit}`),
  createMood: (mood: Mood["mood"], note: string | null) => request<Mood>("/wellness/mood", { method: "POST", body: JSON.stringify({ mood, note }) }),
  symptoms: () => request<Symptom[]>("/wellness/symptoms"),
  createSymptoms: (payload: Omit<Symptom, "id" | "created_at">) => request<Symptom>("/wellness/symptoms", { method: "POST", body: JSON.stringify(payload) }),
  journals: (offset = 0) => request<Journal[]>(`/wellness/journal?limit=${JOURNAL_PAGE}&offset=${offset}`),
  createJournal: (title: string, content: string, language: string) =>
    request<Journal & { emergency_message: string | null }>("/wellness/journal", { method: "POST", body: JSON.stringify({ title, content, language }) }),

  // Cycles
  cycles: () => request<Cycle[]>("/cycle"),
  cyclePrediction: () => request<CyclePrediction | null>("/cycle/prediction"),
  createCycle: (last_period_date: string, cycle_length: number) => request<Cycle>("/cycle", { method: "POST", body: JSON.stringify({ last_period_date, cycle_length }) }),

  // Screenings
  pcosHistory: () => request<PCOSPrediction[]>("/pcos/history"),
  predictPCOS: (payload: PCOSPredictPayload) => request<PCOSPrediction>("/pcos/predict", { method: "POST", body: JSON.stringify(payload) }),
  ppdHistory: () => request<PPDAssessment[]>("/ppd/history"),
  assessPPD: (answers: number[], journal_text: string | null) => request<PPDAssessment>("/ppd/assessment", { method: "POST", body: JSON.stringify({ answers, journal_text }) }),

  // Chat & AI Coach (Mother)
  chatHistory: () => request<ChatMessage[]>("/chat/history"),
  sendChat: (message: string, language: string, session_id?: string | null) =>
    request<ChatMessage>("/chat/message", {
      method: "POST",
      body: JSON.stringify(session_id ? { message, language, session_id } : { message, language }),
    }),
  chatVoice: (file: File, language: string, session_id?: string | null) => {
    const sp = new URLSearchParams({ language });
    if (session_id) sp.set("session_id", session_id);
    return uploadMultipart<ChatMessage>(`/chat/voice?${sp.toString()}`, file, tr("Voice message failed"));
  },
  chatSessions: () => request<ChatSessionSummary[]>("/chat/sessions"),
  chatSessionMessages: (sessionId: string) => request<ChatMessage[]>(`/chat/sessions/${sessionId}`),
  deleteChatSession: (sessionId: string) =>
    request<{ message: string; deleted_count: number }>(`/chat/sessions/${sessionId}`, { method: "DELETE" }),
  clearChatHistory: () =>
    request<{ message: string; deleted_count: number }>("/chat/history", { method: "DELETE" }),

  // Caregiver AI Companion Chatbot
  caregiverChat: (message: string, language: string, session_id?: string | null) =>
    request<CaregiverChatResponse>("/caregiver/chat/message", {
      method: "POST",
      body: JSON.stringify(session_id ? { message, language, session_id } : { message, language }),
    }),
  caregiverVoiceChat: (file: File, language: string, session_id?: string | null) => {
    const sp = new URLSearchParams({ language });
    if (session_id) sp.set("session_id", session_id);
    return uploadMultipart<CaregiverChatResponse>(`/caregiver/chat/voice?${sp.toString()}`, file, tr("Voice message failed"));
  },
  caregiverChatSessions: () => request<ChatSessionSummary[]>("/caregiver/chat/sessions"),
  caregiverChatSessionMessages: (sessionId: string) =>
    request<CaregiverChatResponse[]>(`/caregiver/chat/sessions/${sessionId}`),
  deleteCaregiverChatSession: (sessionId: string) =>
    request<{ message: string; deleted_count: number }>(`/caregiver/chat/sessions/${sessionId}`, { method: "DELETE" }),
  caregiverChatHistory: () => request<CaregiverChatResponse[]>("/caregiver/chat/history"),
  clearCaregiverChatHistory: () =>
    request<{ message: string; deleted_count: number }>("/caregiver/chat/history", {
      method: "DELETE",
    }),

  // Nutrition Guide & Hydration & Myths
  myNutrition: () => request<MotherNutritionData>("/nutrition/me"),
  updateNutritionPreferences: (preferences: {
    dietary_preferences: string[];
    dietary_restrictions: string[];
    allergies: string[];
    breastfeeding: boolean | null;
  }) => request<typeof preferences>("/nutrition/preferences", { method: "PUT", body: JSON.stringify(preferences) }),
  updateNutritionInteraction: (key: string, completed: boolean, saved: boolean) =>
    request<{ recommendation_key: string; completed: boolean; saved: boolean }>(
      `/nutrition/interactions/${encodeURIComponent(key)}?completed=${completed}&saved=${saved}`,
      { method: "PUT" },
    ),
  caregiverNutrition: (accessId: string) =>
    request<CaregiverNutritionData>(`/nutrition/caregiver/connections/${accessId}`),
  checkinToday: () => request<CheckinToday>("/checkins/today"),
  saveCheckin: (body: { topic: CheckinTopic; score: number; note: string | null; language: string }) =>
    request<CheckinToday>("/checkins/today", { method: "PUT", body: JSON.stringify(body) }),
  checkinVoice: (file: File, answer: { topic: CheckinTopic; score: number; language: string }) => {
    const sp = new URLSearchParams({ topic: answer.topic, score: String(answer.score), language: answer.language });
    return uploadMultipart<CheckinToday>(`/checkins/today/voice?${sp.toString()}`, file, tr("Voice note failed"));
  },
  skipCheckin: (topic: CheckinTopic) =>
    request<CheckinToday>("/checkins/today/skip", { method: "POST", body: JSON.stringify({ topic }) }),
  checkinNotices: () => request<CheckinTrendNotice[]>("/checkins/notices"),
  openCheckinNotice: (id: string) => request<void>(`/checkins/notices/${id}/open`, { method: "POST" }),
  checkinCaregiverHelp: (accessId: string) => request<{ topic: CheckinTopic }>(`/checkins/caregiver/${accessId}`),
  patientCheckins: (patientId: string) => request<PatientCheckins>(`/doctor/patients/${patientId}/checkins`),
  patientCheckinSummary: (patientId: string) =>
    request<{ summary: string | null }>(`/doctor/patients/${patientId}/checkins/summary`, { method: "POST" }),
  careAlerts: () => request<CareAlertList>("/care-alerts"),
  /** Live alert stream (SSE over fetch so the Bearer token stays in a header). Resolves when the server closes it. */
  careAlertStream: (onAlerts: (data: CareAlertList) => void, signal: AbortSignal) => streamCareAlerts(onAlerts, signal),
  openCareAlert: (alertId: string) => request<void>(`/care-alerts/${alertId}/open`, { method: "POST" }),
  acknowledgeCareAlert: (alertId: string) => request<void>(`/care-alerts/${alertId}/acknowledge`, { method: "POST" }),
  careAlertPreferences: () => request<{ sound_enabled: boolean }>("/care-alerts/preferences"),
  setCareAlertSound: (sound_enabled: boolean) =>
    request<{ sound_enabled: boolean }>("/care-alerts/preferences", { method: "PUT", body: JSON.stringify({ sound_enabled }) }),
  conversations: () => request<{ conversations: Conversation[]; total_unread: number }>("/messages/conversations"),
  conversationMessages: (conversationId: string) =>
    request<{ conversation_id: string; kind: ConversationKind; messages: DirectMessage[] }>(
      `/messages/conversations/${conversationId}/messages`,
    ),
  sendDirectMessage: (conversationId: string, body: string) =>
    request<DirectMessage>(`/messages/conversations/${conversationId}/messages`, {
      method: "POST",
      body: JSON.stringify({ body }),
    }),
  doctorNutritionPatients: () => request<{ id: string; name: string; assigned: boolean }[]>("/nutrition/doctor/patients"),
  assignStandardNutrition: (patientId: string, category: NutritionGuidelineCategory, note: string | null) =>
    request<NutritionCarePlan>(`/nutrition/doctor/patients/${patientId}/assign-standard`, {
      method: "POST",
      body: JSON.stringify({ category, note }),
    }),
  doctorPatientNutrition: (patientId: string) =>
    request<DoctorNutritionData>(`/nutrition/doctor/patients/${patientId}`),
  createDoctorNutritionDraft: (patientId: string, payload: NutritionDraftPayload) =>
    request<NutritionCarePlan>(`/nutrition/doctor/patients/${patientId}/plans`, { method: "POST", body: JSON.stringify(payload) }),
  updateDoctorNutritionDraft: (patientId: string, planId: string, payload: NutritionDraftPayload) =>
    request<NutritionCarePlan>(`/nutrition/doctor/patients/${patientId}/plans/${planId}`, { method: "PUT", body: JSON.stringify(payload) }),
  publishDoctorNutritionPlan: (patientId: string, planId: string) =>
    request<NutritionCarePlan>(`/nutrition/doctor/patients/${patientId}/plans/${planId}/publish`, { method: "POST" }),
  discontinueDoctorNutritionPlan: (patientId: string, planId: string) =>
    request<{ id: string; status: string }>(`/nutrition/doctor/patients/${patientId}/plans/${planId}/discontinue`, { method: "POST" }),
  nutritionPlans: (category?: string) => request<{ count: number; plans: NutritionPlanItem[]; disclaimer: string }>(category ? `/nutrition/plans?category=${encodeURIComponent(category)}` : "/nutrition/plans"),
  hydration: () => request<{ cups: number; target_cups: number; percent: number; date: string }>("/nutrition/hydration"),
  updateHydration: (cups: number, target_cups = 8) => request<{ cups: number; target_cups: number; percent: number }>("/nutrition/hydration", { method: "POST", body: JSON.stringify({ cups, target_cups }) }),
  healthMyths: () => request<HealthMythItem[]>("/nutrition/myths"),

  // Caregiver Companion
  caregiver: (category: "videos" | "tips" | "articles") => request<CaregiverContent[]>(`/caregiver/${category}`),

  // CareCircle QR TrustVault
  getCareCircleQR: () => request<{ token: string; qr_payload: string; expires_at: string }>("/carecircle/qr"),
  generateCareCircleQR: () => request<{ token: string; qr_payload: string; expires_at: string; message: string }>("/carecircle/qr/generate", { method: "POST" }),
  requestCareCircleAccess: (token: string, relationship_label = "Caregiver") => request<{ id: string; status: string; message: string }>("/carecircle/request-access", { method: "POST", body: JSON.stringify({ token, relationship_label }) }),
  careCircleRequestStatus: (requestId: string) => request<{ id: string; status: string }>(`/carecircle/requests/${requestId}/status`),
  careCircleRequests: () => request<CareCircleRequestItem[]>("/carecircle/requests"),
  respondCareCircleRequest: (requestId: string, action: "approve" | "reject", scopes?: CareCircleScopes) => request<{ id: string; status: string; message: string }>(`/carecircle/requests/${requestId}/respond`, { method: "POST", body: JSON.stringify({ action, ...(scopes || {}) }) }),
  revokeCareCircleAccess: (requestId: string) => request<{ id: string; status: string; message: string }>(`/carecircle/requests/${requestId}/revoke`, { method: "POST" }),
  careCircleConnections: () => request<CareCircleConnectionItem[]>("/carecircle/connections"),
  careCircleSharedSummary: (accessId: string) => request<Record<string, unknown>>(`/carecircle/shared-summary/${accessId}`),
  careCircleChatHistory: (accessId: string) => request<ChatMessage[]>(`/carecircle/chat-history/${accessId}`),

  // Doctor Portal
  doctorPatients: () => request<DoctorPatientItem[]>("/doctor/patients"),
  doctorPatientTimeline: (patientId: string) => request<Record<string, unknown>>(`/doctor/patients/${patientId}/timeline`),
  doctorPatientChatHistory: (patientId: string) => request<ChatMessage[]>(`/doctor/patients/${patientId}/chat-history`),
  doctorEscalations: () => request<{ case_id: string; mother_id: string; mother_name: string; severity: string; risk_type: string; status: string; created_at: string }[]>("/doctor/escalations"),
  doctorAddNote: (patientId: string, payload: { clinical_observations: string; follow_up_recommendation?: string; prescribed_advice?: string }) => request<Record<string, unknown>>(`/doctor/patients/${patientId}/notes`, { method: "POST", body: JSON.stringify(payload) }),
  doctorChat: (message: string, language: string, patient_id?: string | null, session_id?: string | null) =>
    request<DoctorChatResponse>("/doctor/chat/message", {
      method: "POST",
      body: JSON.stringify({
        message,
        language,
        ...(patient_id ? { patient_id } : {}),
        ...(session_id ? { session_id } : {}),
      }),
    }),
  doctorVoiceChat: (file: File, language: string, patient_id?: string | null, session_id?: string | null) => {
    const sp = new URLSearchParams({ language });
    if (patient_id) sp.set("patient_id", patient_id);
    if (session_id) sp.set("session_id", session_id);
    return uploadMultipart<DoctorChatResponse>(`/doctor/chat/voice?${sp.toString()}`, file, tr("Voice message failed"));
  },
  doctorChatSessions: () => request<ChatSessionSummary[]>("/doctor/chat/sessions"),
  doctorChatSessionMessages: (sessionId: string) =>
    request<DoctorChatResponse[]>(`/doctor/chat/sessions/${sessionId}`),
  deleteDoctorChatSession: (sessionId: string) =>
    request<{ message: string; deleted_count: number }>(`/doctor/chat/sessions/${sessionId}`, { method: "DELETE" }),
  doctorChatHistory: () => request<DoctorChatResponse[]>("/doctor/chat/history"),
  clearDoctorChatHistory: () =>
    request<{ message: string; deleted_count: number }>("/doctor/chat/history", {
      method: "DELETE",
    }),

  // Admin
  adminUsers: () => request<User[]>("/admin/users"),
  adminUpdateUser: (userId: string, payload: AdminUserUpdatePayload) =>
    request<User>(`/admin/users/${userId}`, { method: "PATCH", body: JSON.stringify(payload) }),
  adminAuditLogs: () => request<Record<string, unknown>[]>("/admin/audit-logs"),
  adminDashboard: () => request<Record<string, unknown>>("/admin/dashboard"),

  // HerReach Healthcare Discovery
  herreachFacilities: (params: { query?: string; category?: string; lat?: number; lng?: number; area?: string; radius?: number } = {}) => {
    const searchParams = new URLSearchParams();
    if (params.query) searchParams.set("query", params.query);
    if (params.category) searchParams.set("category", params.category);
    if (params.lat !== undefined && params.lat !== null) searchParams.set("lat", String(params.lat));
    if (params.lng !== undefined && params.lng !== null) searchParams.set("lng", String(params.lng));
    if (params.area) searchParams.set("area", params.area);
    if (params.radius) searchParams.set("radius", String(params.radius));
    const qs = searchParams.toString();
    return request<FacilitySearchResponse>(qs ? `/herreach/facilities?${qs}` : "/herreach/facilities");
  },
  herreachRecommendations: () => request<HerReachRecommendationsResponse>("/herreach/recommendations"),
  herreachHelplines: () => request<OfficialHelpline[]>("/herreach/helplines"),

  // Notifications
  notifications: () => request<Alert[]>("/notifications"),

  // Education & Resource Library
  educationCategories: () => request<EducationCategories>("/education/categories"),
  educationResources: (params?: { content_type?: string; language?: string; category?: string; search?: string; limit?: number; offset?: number }) => {
    const sp = new URLSearchParams();
    if (params?.content_type) sp.set("content_type", params.content_type);
    if (params?.language) sp.set("language", params.language);
    if (params?.category) sp.set("category", params.category);
    if (params?.search) sp.set("search", params.search);
    if (params?.limit) sp.set("limit", String(params.limit));
    if (params?.offset) sp.set("offset", String(params.offset));
    const qs = sp.toString();
    return request<EducationalResource[]>(qs ? `/education/resources?${qs}` : "/education/resources");
  },
  educationVideos: (params?: { language?: string; category?: string; search?: string }) => {
    const sp = new URLSearchParams();
    if (params?.language) sp.set("language", params.language);
    if (params?.category) sp.set("category", params.category);
    if (params?.search) sp.set("search", params.search);
    const qs = sp.toString();
    return request<EducationalResource[]>(qs ? `/education/videos?${qs}` : "/education/videos");
  },
  educationArticles: (params?: { language?: string; category?: string; search?: string }) => {
    const sp = new URLSearchParams();
    if (params?.language) sp.set("language", params.language);
    if (params?.category) sp.set("category", params.category);
    if (params?.search) sp.set("search", params.search);
    const qs = sp.toString();
    return request<EducationalResource[]>(qs ? `/education/articles?${qs}` : "/education/articles");
  },
  educationResource: (id: string) => request<EducationalResource>(`/education/resources/${id}`),
  articleTranslation: (id: string, language: string) =>
    request<ArticleTranslation>(`/education/articles/${id}/translation?language=${encodeURIComponent(language)}`),
};

async function streamCareAlerts(onAlerts: (data: CareAlertList) => void, signal: AbortSignal, retry = true): Promise<void> {
  const headers: Record<string, string> = { Accept: "text/event-stream" };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const response = await fetch(`${API_BASE}/care-alerts/stream`, { headers, signal, cache: "no-store" });
  if (response.status === 401 && retry && refreshToken) {
    try {
      setTokens(await request<TokenPair>("/auth/refresh", { method: "POST", body: JSON.stringify({ refresh_token: refreshToken }) }, false));
    } catch {
      setTokens(null);
      throw new Error("Session expired");
    }
    return streamCareAlerts(onAlerts, signal, false);
  }
  if (!response.ok || !response.body) throw new Error(`Alert stream failed (${response.status})`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    let end = buffer.indexOf("\n\n");
    while (end >= 0) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      end = buffer.indexOf("\n\n");
      let event = "message";
      const data: string[] = [];
      for (const line of frame.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      if (event === "alerts" && data.length) onAlerts(JSON.parse(data.join("\n")) as CareAlertList);
    }
  }
}

async function uploadMultipart<T>(path: string, file: File, fallbackErr: string, retry = true): Promise<T> {
  const form = new FormData();
  form.append("file", file);
  const token = accessToken || (typeof sessionStorage !== "undefined" ? sessionStorage.getItem("nurtureher_access_token") : null);
  const response = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    body: form,
  });
  if (response.status === 401 && retry && refreshToken) {
    try {
      const tokens = await request<TokenPair>("/auth/refresh", { method: "POST", body: JSON.stringify({ refresh_token: refreshToken }) }, false);
      setTokens(tokens);
      return uploadMultipart<T>(path, file, fallbackErr, false);
    } catch {
      setTokens(null);
    }
  }
  if (!response.ok) {
    const errBody = await response.json().catch(() => null);
    throw new Error(parseApiErrorMessage(errBody?.detail, response.statusText || fallbackErr));
  }
  return response.json() as Promise<T>;
}

export async function uploadVoice(file: File, language: string) {
  return uploadMultipart<ChatMessage>(`/chat/voice?language=${encodeURIComponent(language)}`, file, tr("Voice message failed"));
}

export async function uploadCaregiverVoice(file: File, language: string) {
  return uploadMultipart<CaregiverChatResponse>(
    `/caregiver/chat/voice?language=${encodeURIComponent(language)}`,
    file,
    tr("Caregiver voice message failed"),
  );
}

export async function uploadDoctorVoice(file: File, language: string, patientId?: string | null) {
  const params = new URLSearchParams({ language });
  if (patientId) params.set("patient_id", patientId);
  return uploadMultipart<DoctorChatResponse>(
    `/doctor/chat/voice?${params.toString()}`,
    file,
    tr("Doctor voice message failed"),
  );
}
