# slidev-addon-poll

Slidev addon that embeds a poll question as an iframe on a slide. The question is displayed via the [poll app](..)'s `/show/` page — no live polling, no submissions, display-only.

## Setup

In your Slidev project's `package.json`:

```json
{
  "slidev": {
    "addons": ["../poll/slidev-addon-poll"]
  }
}
```

Optional — set the poll server URL in `.env.local`:

```
VITE_POLL_SERVER=http://localhost:4004
```

## Usage

```md
<Poll
  question="What does `git rebase` do?"
  type="multiple-choice"
  :choices="['Merges branches', 'Replays commits onto a new base', 'Deletes a branch', 'Creates a tag']"
/>

---

<Poll
  question="Explain the difference between **stack** and **heap** memory."
  type="open-ended"
/>

---

<Poll
  question="Write a function that returns the nth Fibonacci number."
  type="coding"
  language="python"
  starter_code="def fib(n):
    pass"
/>
```

## Props

| Prop           | Type             | Default                          | Description                                      |
| -------------- | ---------------- | -------------------------------- | ------------------------------------------------ |
| `question`     | `String`         | *(required)*                     | Question text — markdown supported               |
| `type`         | `String`         | `'open-ended'`                   | `'multiple-choice'`, `'open-ended'`, or `'coding'` |
| `choices`      | `Array\|String`  | `[]`                             | Answer choices — array or comma-separated        |
| `language`     | `String`         | `''`                             | Coding language (required when `type='coding'`)  |
| `starter_code` | `String`         | `''`                             | Pre-filled code for students (coding only)       |
| `server`       | `String`         | `VITE_POLL_SERVER` or `http://localhost:4004` | Base URL of the poll app          |
