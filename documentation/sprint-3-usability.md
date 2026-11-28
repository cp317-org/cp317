# Sprint Three usability review

The notes, quiz history, and discussion journeys are ready for teammate review. The local checks below cover UX-3, the sprint story about clear labels, speed of use, and access to common features.

## Tasks for the reviewer

Sign in to the local Account workspace with the prepared review account. Try these tasks on desktop and at phone width before reading the results. Note the first label you looked for, anything that took an extra step, and any place where you lost your work or your position.

- Find the saved note that mentions *idempotency*, change a sentence, save it, and reopen it.
- Open *HTTP methods in practice*. Find the question you missed last time and compare your answer with the correct one.
- Leave another edit unfinished in the note. Open *When should a client retry a request?* in Discussions and resume editing where you left off.

## Local results

Chromium checks on November 27, 2026 used a 1440 × 900 desktop viewport and a 390 × 844 phone viewport. The final runs used authenticated local Django sessions and PostgreSQL with synthetic notes, attempts, and discussion posts. Action counts cover button activations and exclude typing.

| Journey | Before | After |
| --- | --- | --- |
| Find and edit a note | A word deep in a note found the right result, but its preview still showed only the opening line. The heading counted every note. | The preview highlights the matching passage and the count reflects the search. Clearing the query restores the list. Edits saved and reopened on both screens. |
| Review a past mistake | Reaching the review for a non-default quiz took four desktop actions and five phone actions. The student had to scan all the questions and infer the wrong choice from its styling. | The review took four actions on both screens. It opens to the missed questions and labels the student's answer and the correct answer. Reload reopened the selected quiz's history. |
| Return from a discussion | The unsaved edit survived a normal switch. After opening a post, the workspace navigation had scrolled above the viewport on both screens. The demo sign-in shortcut could discard an edit without confirmation. | The discussion's **Return to note** button was visible at both sizes. It restored the exact unsaved text and placed the cursor back in the editor. Canceling the demo sign-in prompt also preserved the draft. |

The phone checks used a browser viewport. Independent classroom feedback and testing on physical phones remain open. Record the reviewer's observations before updating the sprint workbook.
