import { useParseJob } from "../lib/parseJob";
import { Spinner } from "./ui";

// On the + at the top right and its "Upload a syllabus" item, so a syllabus read while the student is on another
// page isn't forgotten: a spinner while it's read, then a dot until they go back to Upload to review it
// (lib/parseJob.ts). Decorative: parseStatusText() in lib/parseJob.ts gives the words for screen readers.
function UploadBadge() {
  const job = useParseJob();
  if (job.status === "idle") return null;
  return (
    <span className="tab-status" aria-hidden="true">
      {job.status === "reading" ? <Spinner /> : <span className="tab-dot" />}
    </span>
  );
}

export default UploadBadge;
