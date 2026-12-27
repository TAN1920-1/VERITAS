export type UserRole = "faculty" | "student" | "admin";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: string;
  university_id?: string | null;
  university_name?: string | null;
  student_number?: string | null;
  department?: string | null;
  created_at: string;
  activated_at?: string | null;
  last_login_at?: string | null;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: AuthUser;
}

export interface University {
  id: string;
  name: string;
  domain?: string | null;
}

export interface Invitation {
  token: string;
  role: string;
  university_id: string;
  university_name?: string | null;
  email?: string | null;
  expires_at: string;
  used: boolean;
  created_at: string;
}

export interface RubricCriterion {
  name: string;
  description: string;
  weight?: number | null;
}

export interface Assessment {
  id: string;
  title: string;
  description: string;
  programming_language: string;
  requirements: string;
  rubric_criteria: RubricCriterion[];
  created_at: string;
  deadline?: string | null;
  status: string;
  submission_count?: number;
}

export interface ConceptItem {
  name: string;
  functions: string[];
  line_range: string;
  explanation: string;
}

export interface ASTFunction {
  name: string;
  start_line: number;
  end_line: number;
  parameters: string[];
}

export interface ASTClass {
  name: string;
  start_line: number;
  end_line: number;
  methods: string[];
}

export interface ASTLoop {
  type: string;
  start_line: number;
  end_line: number;
}

export interface ASTConditional {
  start_line: number;
  end_line: number;
  has_else: boolean;
}

export interface ASTSummary {
  valid_syntax: boolean;
  syntax_error?: string | null;
  line_count: number;
  functions: ASTFunction[];
  classes: ASTClass[];
  imports: string[];
  loops: ASTLoop[];
  conditionals: ASTConditional[];
  calls: { name: string; line: number }[];
  returns: { line: number }[];
  concepts: string[];
  // Phase 2 — deeper structural extraction (optional for older records).
  variables?: { name: string; line: number; scope: string }[];
  comprehensions?: { kind: string; start_line: number; end_line: number }[];
  try_blocks?: { start_line: number; end_line: number; handlers: string[] }[];
  call_edges?: { caller: string; callee: string; line: number }[];
  edge_cases?: { kind: string; line: number; detail: string }[];
  recursive_functions?: string[];
  globals?: string[];
  nested_loop_depth?: number;
  max_nesting_depth?: number;
  complexity_score?: number;
}

export interface Submission {
  id: string;
  assessment_id: string;
  assessment_title?: string | null;
  student_identifier: string;
  original_filename: string;
  source_code: string;
  explanation: string;
  artifact_summary?: ASTSummary | null;
  identified_concepts: ConceptItem[];
  ai_summary?: string | null;
  submitted_at: string;
  analysis_status: "pending" | "completed" | "syntax_error" | "failed";
  is_demo_sample: boolean;
  demo_sample_key?: string | null;
  viva_status?: string | null;
  practical_status?: string | null;
  evidence_status?: string | null;
  proctoring_violation_count?: number;
  proctoring_flagged?: boolean;
  proctoring_suspended?: boolean;
}

export interface AnalysisResponse {
  submission_id: string;
  analysis_status: string;
  ast_summary: ASTSummary;
  ai_summary?: string | null;
  identified_concepts: ConceptItem[];
  llm_source: string;
}

export interface SourcePointer {
  function_name?: string | null;
  start_line: number;
  end_line: number;
}

export interface VivaQuestion {
  id: string;
  submission_id: string;
  question_text: string;
  question_type: string;
  category?: string | null;
  source_pointer: SourcePointer;
  related_concept: string;
  difficulty: string;
  evaluation_focus: string;
}

export interface VivaAnswerEntry {
  question_id: string;
  answer_text: string;
  is_followup: boolean;
  demonstrates_understanding?: boolean | null;
  assessment_note?: string | null;
  evaluation_source?: string | null;
  confidence?: number | null;
  evidence?: string[];
  submitted_at: string;
}

export interface VivaFollowupEntry {
  question_id: string;
  followup_question: string;
  answered: boolean;
  created_at: string;
}

export interface VivaSession {
  id: string;
  submission_id: string;
  questions: VivaQuestion[];
  answers: VivaAnswerEntry[];
  followups: VivaFollowupEntry[];
  current_question_index: number;
  pending_followup?: VivaFollowupEntry | null;
  session_status: "in_progress" | "completed";
  llm_source: string;
  generation_metadata?: {
    source?: string;
    provider?: string | null;
    provider_configured?: boolean | null;
    provider_available?: boolean | null;
    question_count?: number;
    generated_at?: string;
  } | null;
  created_at: string;
}

export interface VivaAnswerResponse {
  session: VivaSession;
  needs_followup: boolean;
  followup_question?: string | null;
  assessment_note?: string | null;
  advance_to_next: boolean;
  session_completed: boolean;
}

export interface PracticalTask {
  id: string;
  submission_id: string;
  task_description: string;
  task_type: "modification" | "debugging";
  original_code: string;
  test_summary: string[];
  llm_source: string;
  // "validated" only when the generated tests passed against the task's own reference solution.
  validation_status?: "validated" | "unvalidated";
  created_at: string;
}

export interface PracticalRun {
  id: string;
  practical_task_id: string;
  execution_status: "completed" | "timeout" | "error" | "infrastructure_error";
  exit_code: number;
  stdout: string;
  stderr: string;
  execution_time: number;
  passed: boolean;
  tests_total: number;
  tests_passed: number;
  created_at: string;
}

export type CriterionStatus = "Supported" | "Partial" | "Needs review";

export interface ProctoringEvent {
  event_type: string;
  context: string;
  detail: string;
  occurred_at: string;
}

export interface CriterionEvidence {
  criterion_name: string;
  status: CriterionStatus;
  supporting_code_evidence: string[];
  supporting_viva_evidence: string[];
  practical_execution_evidence: string;
  explanation: string;
  confidence_limitations: string;
  evaluation_source?: string;
  confidence?: number;
  faculty_override_status?: CriterionStatus | null;
  faculty_override_reason?: string | null;
}

export interface EvidenceReport {
  id: string;
  submission_id: string;
  assessment_title?: string | null;
  student_identifier?: string | null;
  original_filename?: string | null;
  rubric_results: CriterionEvidence[];
  overall_summary: string;
  faculty_decision: {
    overall_decision: "approved" | "overridden" | "needs_followup" | "pending";
    reviewer_note: string;
    reviewed_at?: string | null;
  };
  llm_source: string;
  proctoring_violation_count?: number;
  proctoring_flagged?: boolean;
  proctoring_suspended?: boolean;
  proctoring_events?: ProctoringEvent[];
  provisional_mark?: number | null;
  proctoring_penalty?: number;
  created_at: string;
  updated_at: string;
}
