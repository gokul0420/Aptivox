export type Sensitivity = "low" | "medium" | "high";

export interface ProctorConfig {
  sensitivity: Sensitivity;
  scale: number;
  confirm_frames: number;
  gaze_away_seconds: number;
  face_min_confidence: number;
  object_min_score: number;
  gaze_yaw_degrees: number;
  gaze_pitch_degrees: number;
  interval_ms: number;
  object_interval_ms: number;
  cooldown_seconds: number;
  snapshot_max_kb: number;
  mic_check_seconds: number;
  mic_min_level: number;
  background_max_edge_density: number;
  paste_alert_chars: number;
  mediapipe_wasm_url: string;
  face_model_url: string;
  coco_base: "lite_mobilenet_v2" | "mobilenet_v1" | "mobilenet_v2";
  evidence_bucket: string;
}

export interface PublicConfig {
  supabase: { url: string; anon_key: string };
  app_url: string;
  ai_hotkey: string;
  idle_prompt_seconds: number;
  autosave_debounce_ms: number;
  otp_resend_cooldown_seconds: number;
  dev_otp_bypass: boolean;
  pass_threshold: number;
  token: {
    amber_percent: number;
    red_percent: number;
    high_consumption_multiplier: number;
    summarize_after_turns: number;
  };
  proctor: ProctorConfig;
  recording: { chunk_seconds: number; video_bits_per_second: number; bucket: string };
  split: { default_left_percent: number; max_percent: number; editor_default_height_percent: number };
  skills: string[];
  review: { override_reason_min_chars: number };
}

declare global {
  interface Window {
    __APP_CONFIG__?: PublicConfig | null;
  }
}
