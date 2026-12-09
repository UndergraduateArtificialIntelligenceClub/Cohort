import { supabase } from "./supabase";

// Bug reports (supabase/migrations/20261225100000_bug_reports.sql): anyone can send one from the Report a bug page
// (pages/ReportBug.tsx, linked in the footer), and the team reads them on /admin and pays coins for each, by how big
// it was. The team never sees who sent one, except their own (20261228110000_review_own_bug_reports.sql). No UI here.

export const MIN_REPORT = 10;
export const MAX_REPORT = 2000;
export const MAX_NOTE = 300;
export const MAX_COINS = 1000;

export type BugStatus = "open" | "paid" | "closed";

export type MyBugReport = {
  id: number;
  body: string;
  created_at: string;
  status: BugStatus;
  coins: number | null;
  note: string | null;
};

export type TeamBugReport = MyBugReport & {
  page: string | null;
  device: string | null;
  reviewed_at: string | null;
  // How many reports the same person has sent, and how many were paid: to spot someone farming coins
  sender_reports: number;
  sender_paid: number;
  // I sent it (only ever about my own)
  mine?: boolean;
};

// `page`: the path of the page they were on before opening Report a bug. The path only: a query could hold
// something private (an invite code, a search).
export async function reportBug(body: string, page: string | null): Promise<void> {
  const { error } = await supabase.rpc("report_bug", {
    p_body: body,
    p_page: page,
    p_device: navigator.userAgent.slice(0, 300),
  });
  if (error) throw new Error(error.message);
}

export async function myBugReports(): Promise<MyBugReport[]> {
  const { data, error } = await supabase
    .from("bug_reports")
    .select("id, body, created_at, status, coins, note")
    .order("created_at", { ascending: false })
    .limit(20);
  // Before the migration has run there's no table: just no reports yet
  if (error) return [];
  return data as MyBugReport[];
}

// ---------- The team's side (/admin) ----------

export async function teamBugReports(reviewed: boolean): Promise<TeamBugReport[]> {
  const { data, error } = await supabase.rpc("admin_bug_reports", { p_reviewed: reviewed });
  if (error) throw new Error(error.message);
  return data as TeamBugReport[];
}

// Pay a report (coins > 0) or close it without coins (0), with an optional note the reporter sees
export async function reviewBugReport(id: number, coins: number, note: string): Promise<void> {
  const { error } = await supabase.rpc("review_bug_report", { p_report: id, p_coins: coins, p_note: note });
  if (error) throw new Error(error.message);
}
