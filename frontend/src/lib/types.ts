export type Mode = "real" | "demo";

export interface OfferingSummary {
  id: number;
  academic_year: string;
  semester: string;
  enrollment: number | null;
  students_graded: number | null;
  agp: number | null;
  reported_agp: number | null;
  computed_agp: number | null;
  agp_source: string;
  verification_status: string;
  source: string;
  is_demo: boolean;
  imported_at: string;
  notes: string | null;
  instructors: { id: number; name: string; department: string | null }[];
  grade_distribution: GradeRow[];
  total_graded: number;
  failure_count: number;
  failure_percentage: number | null;
  highest_awarded: GradeRow | null;
  lowest_awarded: GradeRow | null;
  classification: Classification;
  warnings: string[];
  course_id?: number;
  course_code?: string;
  course_title?: string;
  department?: string | null;
}

export interface GradeRow {
  label: string;
  count: number;
  percentage: number;
  grade_point: number | null;
  group: string;
}

export interface Classification {
  code: string;
  label: string;
  reason: string;
  rules_version: string;
  thresholds: Record<string, number>;
}

export interface CourseListItem {
  id: number;
  code: string;
  title: string;
  department: string | null;
  is_demo: boolean;
  offerings_count: number;
  latest_offering: {
    id: number;
    academic_year: string;
    semester: string;
    agp: number | null;
    students: number | null;
  } | null;
  instructors: { id: number; name: string; department: string | null }[];
  total_students: number;
  updated_at: string;
}

export interface CourseAnalytics {
  offerings_count: number;
  total_students_graded: number;
  total_enrollment: number;
  average_agp: number | null;
  weighted_agp: number | null;
  latest_agp: number | null;
  oldest_agp: number | null;
  agp_change: number | null;
  aggregate_distribution: GradeRow[];
  failure_count: number;
  failure_percentage: number | null;
  highest_awarded: GradeRow | null;
  lowest_awarded: GradeRow | null;
  classification: Classification;
  history: {
    offering_id: number;
    label: string;
    academic_year: string;
    semester: string;
    agp: number | null;
    enrollment: number | null;
    students_graded: number | null;
    failure_percentage: number | null;
    distribution: Record<string, number>;
    classification: string;
  }[];
  students_total: number;
}

export interface Feedback {
  id: number;
  offering_id: number | null;
  professor_id: number | null;
  course_code: string | null;
  professor_name: string | null;
  title: string;
  personal_notes: string;
  difficulty: number | null;
  workload_hours: number | null;
  recommendation: string | null;
  created_at: string;
  updated_at: string;
  is_private: true;
}

export interface CourseDetail {
  id: number;
  code: string;
  title: string;
  department: string | null;
  notes: string | null;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
  offerings: OfferingSummary[];
  analytics: CourseAnalytics;
  instructors: { id: number; name: string; department: string | null }[];
  grade_scale: { label: string; points: number }[];
  feedback: Feedback[];
  rating_disclaimer: string;
}

export interface ProfessorListItem {
  id: number;
  name: string;
  department: string | null;
  is_demo: boolean;
  offering_count: number;
  courses_count: number;
  total_students: number;
  average_agp: number | null;
}

export interface ProfessorHistoryRow {
  offering_id: number;
  course_id: number;
  course_code: string;
  course_title: string;
  academic_year: string;
  semester: string;
  students: number | null;
  enrollment: number | null;
  agp: number | null;
  agp_source: string;
  failure_percentage: number | null;
  classification: string;
  distribution: GradeRow[];
}

export interface ProfessorAnalytics {
  professor_id: number;
  offerings_count: number;
  courses_count: number;
  total_students_graded: number;
  average_agp: number | null;
  weighted_agp: number | null;
  offering_average_agp: number | null;
  std_dev: number | null;
  agp_min: number | null;
  agp_max: number | null;
  consistency: { code: string; label: string; reason: string };
  aggregate_distribution: GradeRow[];
  failure_count: number;
  failure_percentage: number | null;
  teaching_history: ProfessorHistoryRow[];
  courses: {
    course_id: number;
    course_code: string;
    course_title: string;
    times_taught: number;
    total_students: number;
    average_agp: number | null;
  }[];
  highlights: {
    most_frequent_course: ProfessorAnalytics["courses"][number] | null;
    highest_agp: ProfessorHistoryRow | null;
    lowest_agp: ProfessorHistoryRow | null;
    most_generous: ProfessorHistoryRow | null;
    toughest: ProfessorHistoryRow | null;
  };
  trend: {
    label: string;
    course_code: string;
    agp: number | null;
    students: number | null;
    offering_id: number;
  }[];
  methodology: {
    weighted_average: string;
    simple_average: string;
    std_dev: string;
    note: string;
  };
}

export interface ProfessorDetail {
  id: number;
  name: string;
  department: string | null;
  notes: string | null;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
  analytics: ProfessorAnalytics;
  feedback: Feedback[];
  rating_disclaimer: string;
}

export interface GradeScaleItem {
  label: string;
  points: number;
  group: "top" | "b_range" | "low" | "fail";
}

export interface SettingsPayload {
  profile: { name: string; roll_number: string; department: string; program: string };
  appearance: { theme: "dark" | "light" | "system"; sidebar_mode: "expanded" | "collapsed"; reduce_motion: boolean };
  grade_scale: GradeScaleItem[];
  grade_scale_disclaimer: string;
  classification_thresholds: Record<string, number>;
  classification_rules_version: string;
  default_data_mode: string;
  last_backup_at: string | null;
  app: { name: string; version: string; host: string; privacy: string };
  demo: { counts: { courses: number; professors: number; offerings: number } };
  default_grade_scale: GradeScaleItem[];
}

export interface DashboardData {
  mode: Mode;
  generated_at: string;
  counters: {
    courses: number;
    offerings: number;
    professors: number;
    students: number;
    enrollment: number;
    departments: number;
    grade_records: number;
    verified_offerings: number;
    partial_offerings: number;
    unverified_offerings: number;
    missing_agp: number;
    with_grades: number;
    missing_grades: number;
    discrepancies: number;
    coverage_percentage: number;
  };
  recent: {
    courses: { id: number; label: string; viewed_at: string }[];
    professors: { id: number; label: string; viewed_at: string }[];
    searches: string[];
    imports: {
      id: number;
      filename: string;
      import_type: string;
      rows_imported: number;
      rows_updated: number;
      rows_skipped: number;
      created_at: string;
      is_demo: boolean;
      status: string;
    }[];
  };
  departments: { department: string; offerings: number; average_agp: number | null; students: number }[];
  data_health: {
    years: string[];
    latest_update: string | null;
    database_size_bytes: number;
    backup_count: number;
    last_backup_at: string | null;
    grade_scale_configured: boolean;
  };
  disclaimer: string;
}

export interface SearchResults {
  query: string;
  courses: {
    id: number;
    code: string;
    title: string;
    department: string | null;
    offerings_count: number;
    latest_agp: number | null;
    latest_term: string | null;
    instructors: string[];
  }[];
  professors: { id: number; name: string; department: string | null }[];
  notes: { id: number; title: string; excerpt: string; tags: string | null }[];
  calculations: { id: number; title: string; kind: string }[];
  tools: { id: string; label: string; path: string; group: string }[];
  total: number;
}

export interface Note {
  id: number;
  title: string;
  content: string;
  tags: string | null;
  pinned: boolean;
  created_at: string;
  updated_at: string;
  excerpt: string;
}

export interface Task {
  id: number;
  title: string;
  description: string | null;
  category: "task" | "assignment" | "exam";
  course_code: string | null;
  due_date: string | null;
  due_time: string | null;
  priority: "low" | "medium" | "high";
  done: boolean;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  days_left: number | null;
}

export interface PlannerBlock {
  id: number;
  title: string;
  block_date: string;
  start_time: string;
  end_time: string;
  category: "study" | "class" | "personal" | "break" | "other";
  color: string | null;
}

export interface StudyData {
  items: {
    id: number;
    subject: string;
    course_code: string | null;
    minutes: number;
    session_date: string;
    notes: string | null;
    created_at: string;
  }[];
  summary: {
    today_minutes: number;
    week_minutes: number;
    period_minutes: number;
    session_count: number;
    streak_days: number;
  };
  chart: { date: string; minutes: number }[];
  by_subject: { subject: string; minutes: number }[];
}

export interface PomodoroData {
  items: { id: number; label: string; minutes: number; completed_at: string }[];
  summary: { today_count: number; today_minutes: number; week_count: number; week_minutes: number; total_count: number };
}

export interface AttendanceData {
  items: {
    id: number;
    course_code: string;
    course_name: string | null;
    held: number;
    attended: number;
    target_percentage: number;
    percentage: number | null;
    safe_bunks: number | null;
    classes_needed: number | null;
    below_target: boolean;
  }[];
  summary: {
    courses: number;
    total_held: number;
    total_attended: number;
    overall_percentage: number | null;
    below_target: number;
  };
}

export interface TimetableRow {
  id: number;
  day: string;
  start_time: string;
  end_time: string;
  course_code: string;
  course_name: string | null;
  location: string | null;
  kind: string;
}

export interface PlannedCourseData {
  items: {
    id: number;
    term: string;
    course_code: string;
    course_name: string | null;
    credits: number;
    category: string;
    notes: string | null;
    created_at: string;
  }[];
  terms: { term: string; credits: number; courses: number }[];
  total_credits: number;
}

export interface SemesterRecordRow {
  id: number;
  academic_year: string;
  semester: string;
  course_code: string;
  course_name: string | null;
  credits: number;
  grade: string;
  grade_point: number | null;
  quality_points: number | null;
  include_in_cpi: boolean;
}

export interface SemesterData {
  items: SemesterRecordRow[];
  terms: {
    academic_year: string;
    semester: string;
    term: string;
    courses: number;
    credits: number;
    spi: number | null;
    quality_points: number;
  }[];
  summary: {
    cpi: number | null;
    total_credits: number;
    total_quality_points: number;
    courses: number;
    unknown_grades: string[];
    method: string;
  };
}

export interface CalculationResult {
  kind: string;
  entries: {
    name: string;
    credits: number;
    grade: string;
    grade_point: number;
    quality_points: number;
  }[];
  semester_spi: number | null;
  result: number | null;
  credits: number;
  quality_points: number;
  previous_credits: number;
  previous_cpi: number | null;
  formula: string;
  steps: string[];
  grade_scale_used: Record<string, number>;
  saved_id: number | null;
}

export interface SavedCalculation {
  id: number;
  kind: string;
  title: string;
  inputs: Record<string, unknown> | null;
  result: Record<string, unknown> | null;
  created_at: string;
}

export interface ImportBatchItem {
  id: number;
  filename: string;
  import_type: string;
  status: string;
  is_demo: boolean;
  rows_total: number;
  rows_imported: number;
  rows_updated: number;
  rows_skipped: number;
  rows_failed: number;
  created_at: string;
  reverted_at: string | null;
  can_revert: boolean;
  summary: Record<string, unknown> | null;
}

export interface UploadPayload {
  file_id: string;
  filename: string;
  extension: string;
  size_bytes: number;
  sheet_names: string[];
  sheet: string | null;
  row_count: number;
  columns: string[];
  target_fields: Record<string, { key: string; label: string; required: boolean }[]>;
  grade_labels: string[];
  detected: Record<string, Record<string, string | null>>;
  selected_mapping: Record<string, string | null>;
  preview_rows: Record<string, string>[];
  limits: { max_rows: number; max_size_mb: number };
}

export interface ImportPreview {
  filename: string;
  summary: {
    total_rows: number;
    valid_rows: number;
    error_rows: number;
    duplicate_rows: number;
    new_courses: string[];
    new_professors: string[];
    columns: string[];
  };
  rows: {
    row_number: number;
    status: string;
    fields: Record<string, unknown>;
    errors: string[];
    warnings: string[];
    duplicate: boolean;
  }[];
  rows_truncated: boolean;
  total_rows: number;
  error_rows: ImportPreview["rows"];
  error_rows_truncated: boolean;
  error_rows_count: number;
  duplicate_rows: ImportPreview["rows"];
  duplicate_rows_count: number;
  has_errors: boolean;
  can_commit: boolean;
  grade_labels: string[];
}

export interface ImportCommitResult {
  batch_id: number;
  status: string;
  filename: string;
  import_type: string;
  imported: number;
  updated: number;
  skipped: number;
  failed: number;
  total: number;
  skipped_details: { row: number; reason: string; details?: string[] }[];
  warnings: { row: number; action: string; warnings: string[] }[];
  is_demo: boolean;
}

export interface AuditReport {
  mode: Mode;
  generated_at: string;
  summary: {
    offerings_checked: number;
    severe_issues: number;
    warnings: number;
    issues_total: number;
    courses_without_offerings: number;
  };
  issues: {
    severity: "error" | "warning" | "info";
    type: string;
    record: string;
    offering_id?: number;
    course_id?: number;
    message: string;
  }[];
  issues_truncated: boolean;
  checks: string[];
}

export interface BackupItem {
  filename: string;
  size_bytes: number;
  created_at: string;
  kind: string;
}

export interface HealthPayload {
  status: string;
  app: string;
  version: string;
  database: { engine: string; integrity: string; size_bytes: number; tables: number };
  local_only: boolean;
  frontend_built: boolean;
}

export interface DepartmentOption {
  department: string;
}

export interface PageResult<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}
