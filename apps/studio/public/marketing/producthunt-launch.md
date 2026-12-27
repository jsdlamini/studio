# Product Hunt Launch

## Tagline
A LaTeX/Python/C++ research studio with a live PDF beside your code, AI peer review, and one-click Overleaf import.

## Description

WiserFiles Research Studio is a privacy-first research editor for students and researchers.

**Research Studio (for students & researchers):**
- A real code editor (CodeMirror 6) for LaTeX, Python, and C++ — with a live PDF beside your source
- Instant incremental compile — edit, save, and see the PDF update in a fraction of a second
- Import a full LaTeX/Overleaf project as a zip — chapters, figures, and appendices come along
- Multi-file C++ and Python projects compile and run
- AI writing assistant — summarize, rewrite, expand, improve
- AI peer review — a simulated reviewer's critique before you submit
- Live collaboration — real-time cursors and edits with co-authors
- Computed figures — generate matplotlib plots and auto-embed them in your paper
- Version history with visual diffs
- DOI citation import, CSV-to-LaTeX tables, journal word-limit tracking
- Export to Word or Markdown

**Why it's different:**
The Research Studio combines writing, code, and AI in one reproducible-research workspace. Import an existing Overleaf or LaTeX project and keep going in one click, then collaborate with co-authors in real time and run your analysis code next to your paper.

## First comment

Thanks for checking out WiserFiles Research Studio! I built the LaTeX editor for my own thesis and it grew from there. AI features have a fair daily quota (higher for registered users). Happy to answer questions!

## Maker's note

The editor runs on CodeMirror 6, AI features run on DeepSeek, collaboration uses PostgreSQL LISTEN/NOTIFY + Server-Sent Events (no WebSocket server needed). Multi-file C++ and Python projects compile server-side in an isolated sandbox. Ask me anything about the stack.
