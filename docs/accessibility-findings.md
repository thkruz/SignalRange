# Accessibility findings: Campaign 1, mission 1

Keyboard walk from the home page to the end of the first objective ("Review Mission Brief"), for issue #288.

- **Date and build:** 2026-12-25, production build of commit `d3dab148`, new player, not signed in.
- **Setup:** Brave, headless, 1600 x 900, a local server. The pictures of the menus were not on that server.
- **Keys:** Tab, Shift+Tab, Enter and Escape only. The mouse was not used.
- **Result:** the first objective can be completed with the keyboard. There is no keyboard trap. Two serious findings are open.

The automated check (`e2e/specs/a11y-c1-mission1.spec.ts`) covers 11 screens of this mission and finds no serious fault on
them. It does not open the checklist, does not check focus order and leaves out the logo.

## Findings

| No. | Severity | Finding | WCAG 2.2 | Proposed fix |
| --- | --- | --- | --- | --- |
| 1 | Serious | Focus leaves an open conversation. Tab goes to 11 room controls behind the dark cover, where the player cannot see it. Enter there does not press the control; it closes the conversation. | 2.4.3, 2.4.11 | Keep Tab inside the conversation (`src/modal/dialog-manager.ts`), as the opening page does, or make the room `inert` while it is open. |
| 2 | Serious | The mission brief says "Esc Close", but Escape does nothing once focus is in the page of the brief. That page is from another site, so the game does not get the key. Close is then up to 19 presses of Shift+Tab away; forward there are about 27 stops. | 2.1.1 | Have the docs page send Escape to the game (`postMessage`), and add a "Close" button after the frame. Take the heading link icons out of the Tab order in the `content-only` view. |
| 3 | Moderate | After a correct answer the question covers the screen, but Tab still goes to 11 covered controls. Enter opens the checklist under the cover. | 2.4.3, 2.4.11 | Same method as finding 1, for the answered question (`.quiz-modal-overlay`). |
| 4 | Moderate | A hidden "Close" button of the time penalty message is always in the Tab order (16 x 16 pixels, opacity 0, no focus mark). | 2.4.3, 2.4.7 | Set `visibility: hidden` or `hidden` while the message is not shown (`src/modal/time-penalty-toast.css`). |
| 5 | Moderate | The focus mark of "Open Quiz" is a dark red line around a red button and is hard to see. | 2.4.7, 1.4.11 | Use the white 3-pixel outline of the other room controls (`src/modal/pending-quiz-indicator.css`). |
| 6 | Moderate | The title of the current objective in the checklist is white on orange: contrast 1.97. | 1.4.3 (needs 4.5) | Dark text on the orange, or a darker orange (`src/objectives/objectives-manager.css`). Add the checklist to the automated check. |
| 7 | Moderate | "Correct!" in the question is green `#137928` on dark gray: contrast 2.59. The check mark and the word carry the meaning too. | 1.4.3 (needs 4.5) | A lighter green for the text; keep the button. |
| 8 | Minor | The word "SignalRange" in the header is brand red `#ba160c` on `#1f1f1f`: contrast 2.51. WCAG makes an exception for logos. | 1.4.3 (exception) | Owner's choice: keep it, or put the red behind white letters. |
| 9 | Minor | The red focus mark of the campaign and mission lists has contrast 2.28 against the gray of the selected row. | 1.4.11 (needs 3) | A white line outside the red one, as on the Start button of the opening. |
| 10 | Minor | Enter on a campaign or a mission only shows its details. Focus stays on the list, and the button that opens it is 5 stops (campaign) or 11 stops (mission) further. | none | Enter on the row that is already selected opens it, or focus moves to the button. |
| 11 | Minor | When the second conversation closes, focus goes to the watch at the top right, not to the place it had before or to the next step. | 2.4.3 | Put focus on the control that the next step needs, or on "Mission brief". |

Severity: **serious** = a keyboard player can get lost or stuck for a time; **moderate** = hard to see or confusing, with a
way around; **minor** = small extra effort or a matter of taste.

## The walk

| Step | Tab order | Focus seen | Way out |
| --- | --- | --- | --- |
| Home page | Campaigns, details, Enter campaign, footer links, Contact, header buttons, campaigns. 17 stops, then it repeats. Shift+Tab goes back the same way. | Yes (finding 9) | Yes |
| Mission list | Missions, phases, details, Begin mission | Yes (finding 9) | Yes |
| Opening page | Starts on Start; only Back to missions and Start | Yes, clear | Yes |
| Conversation | Starts on the conversation, then leaves it (finding 1) | No, behind the cover | Enter or Space |
| Room | Mission brief, Checklist, Messages, places, cable list, watch, hidden Close (finding 4) | Yes, clear | Escape opens the pause menu |
| Pause menu | Starts on Resume mission, then top to bottom; stays inside | Yes, clear | Escape (as shown; not pressed) |
| Mission brief | Starts on the window, Close, then the page (finding 2) | Yes | Close returns focus to Mission brief |
| Question | Open Quiz puts focus on the answer; after the answer, focus is on Continue | Yes (findings 3, 5, 7) | Continue |
| Checklist | Starts on the window | Yes (finding 6) | Escape closes it and returns focus to Checklist |

## Not checked

- A screen reader, zoom at 200 % and 400 %, high contrast mode, a phone.
- The brief on a slow line, and the rest of the mission after the first objective.
- The shortcut keys (F for the question, arrows to walk) beyond what the screen shows.
