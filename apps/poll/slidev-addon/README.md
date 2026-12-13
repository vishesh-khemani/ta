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
  question="Which of these are sorting algorithms?"
  type="multiple-choice"
  :choices="['Quicksort', 'Dijkstra', 'Merge sort', 'Binary search']"
  multi_select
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

---

<script setup>
const loopCode = `
for (int i = 0; i <= 10; i += 2) {
    std::cout << i << " ";
}`
</script>

<Poll
  question="What does this code print?"
  type="multiple-choice"
  :choices="['0 2 4 6 8', '0 2 4 6 8 10', '2 4 6 8 10']"
  :code="loopCode"
  language="cpp"
/>
```

For code-reading questions, put the snippet in `code` instead of a fenced block on the slide. Poll shows it on the slide and adds it to the question as a fenced block, so students see it on the poll page and screen readers can read it there. Use `<script setup>` with a template literal when the code has quotes.

## Props

| Prop           | Type             | Default                          | Description                                      |
| -------------- | ---------------- | -------------------------------- | ------------------------------------------------ |
| `question`     | `String`         | *(required)*                     | Question text — markdown supported               |
| `type`         | `String`         | `'open-ended'`                   | `'multiple-choice'`, `'open-ended'`, or `'coding'` |
| `choices`      | `Array\|String`  | `[]`                             | Answer choices — array or comma-separated        |
| `multi_select` | `Boolean`        | `false`                          | Let students pick more than one choice (multiple-choice only) |
| `language`     | `String`         | `''`                             | Coding language (required when `type='coding'`)  |
| `starter_code` | `String`         | `''`                             | Pre-filled code for students (coding only)       |
| `code`         | `String`         | `''`                             | Code snippet the question is about. Shown on the slide and sent with the question (any type). `language` sets its fence label |
| `minutes`      | `Number`         | `0`                              | Time estimate for the poll. Start shows it and sends it with the question; the poll app's admin page counts down from it once the poll is live, then shows overtime |
| `server`       | `String`         | `VITE_POLL_SERVER` or `http://localhost:4004` | Base URL of the poll app          |
