import LegalPage from "../components/LegalPage";
import { CONTACT_EMAIL } from "../lib/legal";

// Privacy Policy: issue #61. Opens logged in and logged out (see App.tsx).
// Every promise here should match the code: what's stored (supabase/migrations/), what other students see
// (study buddy first name only, library never shows the uploader, exam poll totals only from 5 answers), what's
// kept after an account is deleted
// (study buddy reports), and the usage counts (usage_events, which must never hold syllabus text, deadlines or
// messages). If a change makes any of it untrue, update this page in the same PR and change
// TERMS_VERSION and LEGAL_UPDATED in src/lib/legal.ts. Nobody is asked to agree again: people agree once, at
// sign up, and the current version is always on this page.
function Privacy() {
  return (
    <LegalPage title="Privacy Policy">
      <h2>Who we are</h2>
      <p>
        Cohort is a student project made by UAIS, a student club at the University of Alberta. The Cohort team is
        responsible for the information you give Cohort. This policy explains what we collect, why, who can see it
        and how to delete it. We don't sell your data, show ads or use outside analytics services.
      </p>

      <h2>What we collect</h2>
      <p>Mostly what you give us, so Cohort can work:</p>
      <ul>
        <li>
          <strong>Your account:</strong> your @ualberta.ca email and password (stored scrambled, so nobody can read
          it). If you sign in with Google, also your name and basic profile details, like your photo link.
        </li>
        <li>
          <strong>Your calendar:</strong> your deadlines and the syllabus line each came from, dates you add, what
          you've marked done and when, and your settings.
        </li>
        <li>
          <strong>Study buddy:</strong> your courses, bio, matches, group memberships and invitations, messages,
          and anyone you block or report.
        </li>
        <li>
          <strong>Course library:</strong> syllabi you share and mistakes you report.
        </li>
        <li>
          <strong>Exam poll:</strong> your answers to "How ready are you?" before an exam and "How cooked are
          you?" after it, with the course and date.
        </li>
        <li>
          <strong>Notifications:</strong> if you turn them on, what we need to send them without repeats.
        </li>
        <li>
          <strong>Basic usage counts:</strong> like app opens, whether uploads worked, and which link brought you
          here. Never your syllabus, deadlines or messages.
        </li>
      </ul>
      <p>
        Our hosting providers keep standard logs, like IP addresses, for security and fixing problems. Your browser
        remembers your login and a few small settings, plus the link that brought you here until you log in.
      </p>

      <h2>How syllabus text is used</h2>
      <p>
        When you upload a syllabus, its text is sent to our server and on to Google's Gemini AI, which reads out the
        deadlines. We don't keep the file or the full text, only the deadlines you save and the sentence each one
        came from. Google may keep it for a short time to detect abuse, as its terms allow.
      </p>
      <p>
        If you import from Canvas, our server uses your calendar feed link once to download your due dates. We don't
        save the link.
      </p>
      <p>
        We count how many syllabi each account reads per day, to apply the daily upload limit. That count isn't
        saved.
      </p>

      <h2>What other students can see</h2>
      <ul>
        <li>
          <strong>Your calendar</strong> is private. Nobody else can see your deadlines or the dates you add.
        </li>
        <li>
          <strong>Course library:</strong> if you share a syllabus, other users see the course, the instructor's name,
          the deadlines and the sentence each came from, and how many people have used it. They never see who shared
          it. If someone reports a mistake on it, you see their message but not who sent it.
        </li>
        <li>
          <strong>Date changes:</strong> if you add a course from the library and later move one of its dates, or
          type in its final exam's date, classmates who added the same course can be told that some classmates did,
          and which day. They see how many (never fewer than 2), never who.
        </li>
        <li>
          <strong>Study buddy:</strong> your match sees your first name (from your Google account, or "Classmate" if
          you signed up with email), the course you matched in and the messages you send them. Only active matches
          can see your bio if you've written one. Study buddy keeps your email address, CCID and photo private
          from other students. We don't notify them if you block or report them.
        </li>
        <li>
          <strong>Study groups:</strong> invitees can see the inviter's first name, the course, the group name and
          when the invitation expires. Owners can see the first names of students they invited and the status and
          expiry of each invitation. Current members can see the group name, course, members' first names and
          when each member joined. They can read messages sent after their own most recent join. When you leave a
          group, you lose access to its messages.
        </li>
        <li>
          <strong>Exam poll:</strong> other students only ever see totals, like "62% said cooked", and only once
          at least 5 people have answered. Nobody sees what you picked.
        </li>
        <li>
          <strong>Term wrapped:</strong> your end-of-term summary is worked out on your device from your own
          calendar, and only you can open it. The picture is made on your device too. Nobody sees it unless you
          share it yourself.
        </li>
      </ul>

      <h2>Who on our team can see your data</h2>
      <p>
        A few members of the Cohort team can reach the database to run and fix the app. They only look at someone's
        data when they need to, for example to answer your request or to deal with a report. The team looks at
        usage totals across accounts to see how Cohort is working.
      </p>
      <p>
        When you make a study buddy report, we save your reason, the course, both accounts' email addresses,
        and the reported student's first name and bio. A pair report saves up to the last 100 messages. A group
        report saves the selected message and up to two messages on either side that you could see. We save the
        text and send time of each included message so the team can review the report.
      </p>

      <h2>Services we use</h2>
      <p>These companies store or process data for us, only so Cohort can work:</p>
      <ul>
        <li>
          <strong>Supabase:</strong> logins and our database, where everything above is stored. Our database is in
          the United States (US East).
        </li>
        <li>
          <strong>Google Gemini:</strong> reads deadlines from syllabus text.
        </li>
        <li>
          <strong>Google sign-in:</strong> if you choose to log in with Google.
        </li>
        <li>
          <strong>Resend:</strong> sends our signup and password reset emails, so it gets your email address.
        </li>
        <li>
          <strong>Vercel</strong> hosts the website and <strong>Render</strong> runs our syllabus reader.
        </li>
        <li>
          <strong>Your browser's push service</strong> (from Google, Apple or Mozilla, depending on your browser)
          delivers notifications. Notifications are encrypted, so the push service can't read them.
        </li>
      </ul>
      <p>
        This means your information is stored and processed outside Canada, mostly in the United States, and may be
        available to authorities there under their laws.
      </p>

      <h2>Notifications</h2>
      <p>
        Notifications are off until you turn them on and your browser asks your permission. If you do, we send
        deadline reminders (the evening before something is due, or 24 hours before when it has a time, and a
        heads-up 3 days before exams and anything worth 15% or more), a list of what's due today at 9 AM, a
        summary of your week on Sunday morning, a
        nudge to answer the exam poll after a midterm or final, a note when your term wrapped is ready, one reminder to add your courses when a new term starts, a note when classmates changed a date you share, and study
        buddy alerts (a new match or new messages). Pair chat alerts can show your buddy's first name and course.
        Group alerts just say that you have a new group message. Study buddy alerts never include message text.
        Nothing is sent between 11 PM and 8 AM Edmonton time. You can turn each kind off under Notifications on the
        Manage account page, or block notifications in your browser.
      </p>

      <h2>Your agreement record</h2>
      <p>
        When you agree to the Terms and this Privacy Policy, we save which version you agreed to and the time, so we
        know whether to ask you again after a change. Nobody can edit that record. It's deleted with your account.
      </p>

      <h2>How long we keep data</h2>
      <p>
        We keep your data until you delete it or delete your account. A shared syllabus stops showing in the course
        library once its last deadline has passed, and is deleted when you stop sharing it or delete your account.
        Study buddy reports are kept after either account is deleted, so the team can still act on them and spot
        repeat problems. Deleted data can stay in our database provider's backups for a short time before those are
        replaced.
      </p>

      <h2>How to delete your account</h2>
      <p>
        Open the account menu, choose Manage account, then Delete account. This permanently deletes your account,
        deadlines, settings, bio, notification sign-ups, study buddy requests and matches, both sides of each pair
        chat, the syllabi you shared to the course library, your exam poll answers, your usage counts and your
        agreement record. It can't be undone.
      </p>
      <p>
        Deleting your account also removes you and the messages you sent from study groups. If you owned a group,
        your pending invitations are cancelled and the earliest-joined remaining member takes over. Groups with
        members left can continue. We delete the group and its history when the last member leaves. The team keeps
        any reports made by you or about you, including the saved message context described above.
      </p>

      <h2>Your rights</h2>
      <p>
        You can see and edit your deadlines, settings and shared syllabi in the app at any time. To get a copy of
        your data, ask a question about it, correct something you can't change yourself, or make a complaint, email
        us at the address below. We'll answer within 30 days.
      </p>

      <h2>Changes to this policy</h2>
      <p>
        We may change this policy. When we do, we update this page and the date at the top of it, and the new version
        applies from that date. You can read the current version here at any time.
      </p>

      <h2>Contact</h2>
      <p>
        Questions or requests about your privacy? Email us at{" "}
        <a href={`mailto:${CONTACT_EMAIL}`} className="link">
          {CONTACT_EMAIL}
        </a>
        .
      </p>
    </LegalPage>
  );
}

export default Privacy;
