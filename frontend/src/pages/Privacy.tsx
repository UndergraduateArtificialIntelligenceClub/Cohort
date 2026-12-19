import LegalPage from "../components/LegalPage";
import { CONTACT_EMAIL } from "../lib/legal";

// Privacy Policy: issue #61. Opens logged in and logged out (see App.tsx).
// Every promise here should match the code: what's stored (supabase/migrations/), what other students see
// (study buddy first name and chosen picture only, library never shows the uploader, exam poll totals only from 5 answers), what's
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
          <strong>Study buddy:</strong> your courses, bio, picture, matches, study groups and chats, and anyone you
          block or report.
        </li>
        <li>
          <strong>Planner:</strong> the things you add to Today and Later, their times, and when you tick them off.
          Ticked ones are deleted after the day they were ticked.
        </li>
        <li>
          <strong>Stickers:</strong> the stickers you make (a small picture, made on your device from a photo you
          pick; the photo itself is never uploaded), the ones you save, and stickers you report.
        </li>
        <li>
          <strong>Study sessions:</strong> sessions you plan in a chat (the time, and the place and topic if you add
          them) and whether you're going to ones others plan.
        </li>
        <li>
          <strong>Lock in:</strong> each study session you time: when it started and ended, the course or deadline
          you picked for it, and whether you hid it.
        </li>
        <li>
          <strong>Locker:</strong> your coins and what earned them, your badges, quests, what you buy in the shop and
          what you're wearing. Coins can't be bought with money.
        </li>
        <li>
          <strong>Course library:</strong> syllabi you share and mistakes you report.
        </li>
        <li>
          <strong>Exam poll:</strong> your answers to "How ready are you?" before an exam and "How cooked are
          you?" after it, with the course and date.
        </li>
        <li>
          <strong>Bug reports:</strong> what you write, the page you sent it from, your browser and device type, and
          what the team decided. The team sees reports without your name or email.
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
          <strong>Course links:</strong> a course in the library has a link (like mycohort.ca/c/cmput-174) that
          anyone can open, with or without a Cohort account. It shows the course, the instructor's name, each
          deadline's name, date, time, kind and weight, and how many people use it. Never who shared it, and not the
          sentences from the syllabus. Only syllabi shared from December 20, 2026 on have one, and it stops working
          when the course leaves the library.
        </li>
        <li>
          <strong>Date changes:</strong> if you add a course from the library and later move one of its dates, or
          type in its final exam's date, classmates who added the same course can be told that some classmates did,
          and which day. They see how many (never fewer than 2), never who.
        </li>
        <li>
          <strong>Study buddy:</strong> your match sees your first name (from your Google account, or "Classmate" if
          you signed up with email), or the display name you picked on Manage account in its place, your bio and picture if you've added them, the course you matched in, and the
          messages, reactions, GIFs and files you send them. Your picture is whatever you pick on Manage account: a
          photo you upload (we keep a small square copy), an emoji or a color. You can edit or delete a message you
          sent while the chat is open; they see that it was edited, and "Message deleted" where a deleted one was, and
          the deleted text, GIF or file is gone for good. A copy already sent to the Cohort team in a report stays with
          that report. Nobody else sees your bio or picture,
          not even in a study group, and someone stops seeing them once your chat with them ends. Nobody in study
          buddy ever sees your email address, CCID or Google photo, and nobody is told if you block or report them.
        </li>
        <li>
          <strong>Friends:</strong> anyone with a Cohort account who opens your invite link or scans your QR code
          sees your first name and picture before connecting. Once connected, a friend sees the same as a study
          buddy: your first name, bio, picture, the classes you both have this term, and what you send them. Never
          your calendar or your email. Nobody else can find you, since there's no search or username. Making a new
          link turns the old one off. Scanning a code uses your camera only while the scanner is open, on your
          device; nothing from the camera is saved or sent.
        </li>
        <li>
          <strong>Invite contest (January 4 to February 3, 2027):</strong> when someone new joins through your invite
          link, we note that your link brought them, to count invites. While the contest runs, the top 10 inviters are
          shown to everyone logged in to Cohort, with their first name (or display name), emoji picture and how many
          friends they brought. Never a photo or email. Everyone sees their own count and place. To reach the winner,
          the Cohort team uses their U of A email.
        </li>
        <li>
          <strong>Lock in:</strong> while a study session you started is running, the people you have a study buddy
          or friend chat with see your first name, your picture, the course code and how long you've been at it.
          They never see which deadline it's for, and a personal item shows no course at all. They also see your
          total time this week next to theirs, and how many days in a row you've both locked in. Classmates in the
          same course who you don't chat with only see a count ("6 classmates are locked in on CMPUT 204"), never
          fewer than 2, never who. Tick "Hide me" before you start and nobody sees that session or has it counted
          anywhere. Someone stops seeing any of this once your chat with them ends.
        </li>
        <li>
          <strong>Share cards:</strong> a picture you can make of your own numbers (a study session, a streak, your
          heaviest week), with your course codes and never a deadline's name. It's made on your device and nobody
          sees it unless you share it yourself. If you leave "Add my invite link" ticked, your invite link is sent
          with it.
        </li>
        <li>
          <strong>Study groups:</strong> if you're invited to one, you see who invited you, the course and the
          group's name. Members see the group's name, the course, each other's first names and when each person
          joined, and the person who started it sees who they invited and whether they've answered. You only see
          messages sent after you joined, and once you leave, you can't open the group anymore. Members see your
          reactions, and you can edit or delete your messages in the group the same way.
        </li>
        <li>
          <strong>In a chat:</strong> stickers, deadlines you share and study sessions you plan are messages like any
          other, seen by whoever can see the chat. A shared deadline shows its course, title, day, time and weight,
          and the other person can add a copy to their own calendar. Anyone you send a sticker to can save it and use
          it in their own chats, but nobody is ever shown who made a sticker. If you delete your account, your
          stickers are deleted everywhere, including copies others saved.
        </li>
        <li>
          <strong>Your look:</strong> the people you share an active chat with (pair, friend or group) see your avatar
          frame, name color, title and up to 3 badges you pin. Never your coins, your other badges, your
          quests, your theme or your app font.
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
        data when they need to, for example to answer your request or to deal with a report. When you report a
        study buddy or a friend, we save your note, the course (if there is one), both of your email addresses, the reported person's first name
        and bio, their photo if you report a one-on-one chat, and part of the chat: the last 100 messages of a
        one-on-one chat, or in a group, the message you reported and up to two messages either side of it that you
        could see. That's so the team can decide whether to suspend that account. To see what's working, the team
        looks at the usage counts added up across everyone, not person by person.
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
          <strong>KLIPY and GIPHY:</strong> when you search for a GIF in a chat, your search and your device's address
          go to KLIPY to find GIFs, and GIFs in chats load from KLIPY. GIFs sent before we switched to KLIPY still load
          from GIPHY. Neither gets your name, email, messages or any id for you or your device.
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
        buddy alerts (a new match or friend, new messages, or an invitation to a study group). A study buddy alert
        says which course, and for a match, a friend or an invitation who, never what anyone wrote or a group's
        name. Nothing is sent
        between 11 PM and 8 AM Edmonton time. You can turn each kind off under Notifications on the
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
        Open the account menu, choose Manage account, then Delete account. That permanently deletes your account
        and everything linked to it: your deadlines, settings, bio, picture, notification sign-ups, study buddy
        requests, matches and chats (for both of you), the messages you sent in study groups, the files you sent in chats,
        the syllabi you shared to the course library, your exam poll answers, your usage counts and your agreement
        record. It can't be undone. You leave any study groups you're in, and if you started one, whoever joined it
        first takes it over. The only thing kept is any study buddy report made by you or about you, as explained
        above.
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
