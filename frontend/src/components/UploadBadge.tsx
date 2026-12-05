import { useParseJob } from "../lib/parseJob";

// Next to "Upload" in the nav, so a syllabus read while the student is on another tab isn't forgotten:
// a spinner while it's read, then a dot until they go back to Upload to review it (lib/parseJob.ts)
function UploadBadge() {
  const job = useParseJob();
  if (job.status === "reading") {
    return (
      <span className="tab-status" role="status">
        <span className="spinner" />
        <span className="sr-only"> reading your syllabus</span>
      </span>
    );
  }
  if (job.status === "idle") return null;
  return (
    <span className="tab-status">
      <span className="tab-dot" />
      <span className="sr-only">{job.status === "ready" ? " ready to review" : " couldn't read your syllabus"}</span>
    </span>
  );
}

export default UploadBadge;
