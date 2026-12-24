// Shared types. The config files (quietloop.yml, .claude/gates.json) are both compiled into a Project.

/** What a job runs. `shell` is a command line for the shell (written by a person in the config, never by an agent);
 * `argv` runs a program directly with no shell; `adapter` lets a tool adapter build the argv and read its results. */
export type Exec =
  | { kind: "shell"; command: string }
  | { kind: "argv"; argv: string[] }
  | { kind: "adapter"; adapter: string; with: Record<string, unknown> };

/** How a job runs in --changed mode. Shell commands get the files through a {files} placeholder, argv through a
 * "{files}" element, adapters through their own options. `match` picks which changed files count (default: inputs). */
export type ChangedSpec =
  | { kind: "shell"; command: string; match?: string[] }
  | { kind: "argv"; argv: string[]; match?: string[] }
  | { kind: "adapter"; match?: string[] };

export interface Job {
  name: string;
  exec: Exec;
  /** Globs that decide the cache key; undefined means every file. */
  inputs?: string[];
  /** Extra files hashed into the key, even if gitignored. */
  env: string[];
  needs: string[];
  /** Working directory relative to the repo root. */
  cwd?: string;
  timeoutMs: number;
  retries: number;
  /** An optional job is run and reported, but its failure does not fail the workflow or the receipt. */
  optional: boolean;
  changed?: ChangedSpec;
  /** Set on one part of a split job (`shards`): the job it belongs to, and how many parts may run at once. */
  shard?: { of: string; index: number; count: number; parallel: number };
}

export interface Workflow {
  name: string;
  /** Steps run in order; the jobs of one step run in parallel. `needs` adds edges across steps. */
  steps: string[][];
  /** Most jobs running at once; null = all ready jobs. */
  concurrency: number | null;
  description?: string;
}

export interface GuardConfig {
  enabled?: boolean;
  allow?: string[];
  tests?: string[];
  block?: boolean;
}

export interface HookConfig {
  enabled?: boolean;
  profile?: string;
  changed?: boolean;
  redirect?: boolean;
}

export interface Project {
  source: "quietloop.yml" | "gates.json";
  /** Repo-relative path of the config file. */
  file: string;
  /** SHA-256 of the config file's bytes. */
  sha256: string;
  name: string;
  jobs: Record<string, Job>;
  workflows: Record<string, Workflow>;
  /** Split jobs: the job's name and the names of its parts. The parts are in `jobs`, the name itself is not. */
  groups: Record<string, string[]>;
  env: string[];
  /** Commands whose output goes into every cache key (tool versions). A string runs in the shell, an array without one. */
  keyCommands: Array<string | string[]>;
  /** Names of environment variables whose values are part of every cache key (hashed, never printed). */
  envVars: string[];
  reviewTriggers: string[];
  guard: GuardConfig;
  hook: HookConfig;
}

export interface OutputDigest { sha256: string; bytes: number }

/** Evidence that a job passed on given inputs, kept for receipts. */
export interface Proof {
  key: string;
  at: string;
  secs: number;
  flaky?: boolean;
  cmd: string;
  exit?: number | null;
  output?: OutputDigest;
  tests?: TestCounts;
  tool?: string | null;
  narrowed?: Narrowed;
}

/** Far fewer tests ran than at the last full pass. */
export interface Narrowed { was: number; now: number; wasCommand: string; /** The split job whose parts were counted together. */ of?: string }

/** A result reported to quietloop from elsewhere (`quietloop import`), not observed by it. */
export interface Claim {
  key: string;
  at: string;
  result: "pass" | "fail";
  source: string;
  sha256: string;
  tests: TestCounts;
  note?: string;
}

export interface TestCounts { total: number; passed: number; failed: number; skipped: number }

export interface SessionState { turnTree?: string; turnHead?: string; guardKeys?: string[]; guardAcked?: string[]; rounds?: number; at?: string }

/** One clean pass: its cache key, when, and for a full run its evidence. */
export interface Pass { key: string; at: string; proof?: Proof }

export interface State {
  passed: Record<string, string>;
  failed: Record<string, string>;
  last: Record<string, { secs: number; logChars: number }>;
  proof?: Record<string, Proof>;
  /** Per job slot, the latest clean passes, newest first: going back to earlier code reuses its pass. */
  passes?: Record<string, Pass[]>;
  claims?: Record<string, Claim>;
  /** The code (git tree) each job last passed on in full, and its setup besides files: what --changed compares with. */
  fullPass?: Record<string, { tree: string; setup: string }>;
  /** Tests each job is expected to run. `low` is a smaller run since then: its count, base commit and code (git tree). */
  counts?: Record<string, { ran: number; command: string; tree: string; low?: { ran: number; command: string; base: string; tree: string } }>;
  /** For each split job, the keys of the parts whose tests were last counted together. */
  counted?: Record<string, string>;
  /** Where each job's last failure was, to tell whether a test that then passes is one changed here. */
  failedIn?: Record<string, { key: string; where: string[] }>;
  reviewed?: string | null;
  pendingReview?: string;
  sessions?: Record<string, SessionState>;
  /** Per job slot: how many versions of the code each current failure has survived. */
  loop?: Record<string, Record<string, { attempts: number; key: string; title: string }>>;
  /** The required jobs that failed on this exact code (tree), whichever run said so. `quietloop blocked` needs it. */
  red?: { tree: string; jobs: string[] };
  /** The agent's "I'm stuck", valid only for the code it was said about. */
  blocked?: { reason: string; tree: string; jobs: string[]; at: string };
}

export interface TamperFinding { id: string; file: string; line: number | null; detail: string; key?: string }
