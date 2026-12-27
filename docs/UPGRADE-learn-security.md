# Upgrade: security, class privacy, enrolment and lesson fixes

## Before deploying

1. Back up the database: `docker compose exec db pg_dump -U wiserfiles wiserfiles > backup.sql`
2. Add a sandbox secret to `.env` (deployment stops without it):
   `echo "SANDBOX_TOKEN=$(openssl rand -hex 32)" >> .env`
3. Check the server has room. By default the app gets 1.5 GB and 1 CPU and the sandbox 3.5 GB and 2 CPUs.
   Change `STUDIO_MEM_LIMIT`, `STUDIO_CPUS`, `SANDBOX_MEM_LIMIT` and `SANDBOX_CPUS` in `.env` if needed.

Deploy as usual with `./deploy.sh`. Database changes run by themselves on the first request.

## After deploying

1. Replace every key the old app container held: Clerk secret, DeepSeek, Resend, the GitHub App private key and
   the Postgres password. Student code could read them before this change.
   `ENCRYPTION_KEY` also needs replacing, but doing so makes saved GitHub tokens unreadable: users reconnect GitHub.
2. Open each course, then **Invite students**, and press **Make a new link**. Any signed-in user could see the CSC111 code before.
3. Lecturers now see only courses they own or teach. Add co-lecturers on the course page, under Class.
   CSC111 is owned by the system account, so only admins and lecturers added there can manage it.
4. Lecturer email domains now match exactly. If staff use a subdomain, add it in the dashboard settings.

## What changed

- Python, C++, figures and LaTeX run only in the sandbox container. Every run has its own user, private folder,
  limits and a place in a queue. Tests: `sudo node --test scripts/sandbox-runner.test.mjs`
- Shared projects need membership (`lib/project-access.ts`). Existing collaborators keep access.
- Courses, groups, materials and join codes are visible only to the class (`lib/user-roles.ts`, `app/api/groups`).
- Joining: one tap from the link, pasted class lists, class-list-only courses, removing students
  (`lib/course-enrolment.ts`, `app/api/courses/members`).
- Lessons show the real error with a plain explanation. Input lessons use real input. 50 different graded problems
  replace 100 copies that were already solved.
- New Learn area: a visual path, one-exercise lesson screen, phone layout, light and dark.
- Progress, XP, levels, daily goals and streaks are saved to the account and marked on the server
  (`lib/learn-game.ts`, `lib/learn-store.ts`, `app/api/learn`). Old progress in a browser is offered to the student,
  because lab computers are shared.
- Hint tutor (`lib/learn-tutor.ts`, `app/api/learn/hint`): up to three hints, each more direct. It uses the existing
  DeepSeek settings and the daily AI limit. Code in a hint is run first, and the hint is dropped if it solves the
  exercise. Without a key, students get the lesson's own hint.
- During graded challenges the editor's AI may explain code but not write it.
- Assignments (`lib/assignments.ts`, `lib/assignment-store.ts`, `app/api/courses/assignments`): opening time, deadline,
  optional late work and part marks, automatic marking, best result kept. Lecturers can write private exercises.
- Lecturer page per assignment: solved and stuck counts, who to check in with, matching code, marks as CSV.
- `app/api/problem-sets` is gone. It had no screen, and assignments replace it using the same tables.
- Next.js 16.5.3.

### Editor

- Each file keeps its own undo history. Before, undo after switching files put one file's text into another.
- Typing is kept in the browser until it is saved (`lib/editor-draft.ts`), and comes back after a refresh.
- People editing together keep each other's words (`lib/text-merge.ts`), and undo never removes someone else's.
- Mistakes from Python, C++ and LaTeX are marked on their line and explained (`lib/problems.ts`).
- Suggestions, snippets, list and environment handling, 4-space code: `lib/editor-support.ts`.
- LaTeX: symbols, table builder with paste from Excel, references by author or title, pasted pictures, and
  "Update as I type" for signed-in users. Missing packages are added when a symbol, table or picture needs them.
- Importing a ZIP, for example from Overleaf, is part of New Project (`lib/zip-project.ts`).
- Run builds the open C++ program and its helper files, not every program in the project (`lib/run-command.ts`).
- Phones: full-screen text, a key row above the keyboard, and Files, Code, Output and Menu tabs. Tablets: text beside
  the PDF, code above its output.

### Courses and groups

- **Invite students**: QR code, projector view, short code, link, WhatsApp. Who can join: anyone with the link, after
  approval, or the class list only (`components/course-invite.tsx`). New courses start with anyone; the lecturer can
  change it at any time, and going back to anyone lets in students who were still waiting.
- Requests to join can be accepted together or rejected with a reason that the student sees. Requests with a missing or
  repeated student number are left unticked.
- Class lists enrol existing accounts at once. Students can be copied from another course you teach.
- Every course can have practical groups. Lecturers can close a group; students switch only to an open group with space.
- Students ask for a practical group and the lecturer accepts them, together or one by one, or rejects with a reason.
  Moving to another group works the same way, and the student keeps the old place until then. Under Practical groups the
  lecturer can let students join any open group without asking. Asking is the default for every course, old and new;
  students already in a group stay there.
- Group limits hold when many students join at once. A student may be in one group in each course.
- A course's lecturers can now mark, export and delete its groups and edit its students. Before, only admins could.

### Teaching tools in a course

- **Course notes** by week or topic: notes, files (kept in `data/assets/course-files`, up to 25 MB each), videos and
  links. Drafts are for staff only. Notes can be copied from another course you teach; they arrive as drafts.
- Notes are Markdown with maths, Python and C++ that students run and change on the page, and **quick checks**. A
  student answers once. The lecturer sees the results arrive; the server never sends the right answer before that.
- **Online classes**: a link to any service, once or every week. Students get a Join button ten minutes before.
- **Notices**, and **questions** that classmates see without a name. Lecturers and assistants see who asked.
- Files other than PDF and pictures are always downloaded, so an uploaded file can't run as a page of this site.
- Back up `data/assets` together with the database: course files live there.

### Home page and look

- New home page (`components/studio-home.tsx`): greeting, one picture of code becoming a paper, online classes, today's
  goal and the week's practice, work to hand in, courses, projects. Lecturers see who is waiting to join. **New project** is the only start; templates and ZIP
  import are inside it.
- Courses have their own colour and line pattern, on the card and on the course page. Edit and delete are in the card's
  menu.
- One set of colours for the whole app in `app/globals.css`. Boxes have a light line and no shadow or gradient. Only
  things that float, like menus, use `--shadow-float`.

### Name and icon

- The app is now called **Studio** and the company **Spanway** wherever people see them. Database tables, saved browser
  data and package names keep `wiserfiles`, so nobody loses work.
- New icon in the browser tab, on phone home screens and in the header.
- **Before deploying:** invitation emails now come from `invites@spanway.si` by default. Verify `spanway.si` in Resend,
  and change `RESEND_FROM_EMAIL` in the server's `.env` if it still has the old address.

## Known limits

- Assignments are practice and coursework tools, not a secure exam: nothing stops a student using another tab or device.
- The deadline is one time for the whole class. For an extension, accept late work and adjust the mark yourself.
- The tutor sends the exercise, the student's code and its output to DeepSeek. No name, email or student number is
  added, but students can type anything into their code, so tell them.
- The AI block during challenges is in the editor only. It stops casual use, not a determined student.
- `xlsx` (used by the shared PDF tools) has two published warnings and no fixed release on npm.
- The sandbox still has internet access, by design, so student programs can download datasets.
