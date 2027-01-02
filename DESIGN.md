# Design rules

How every screen looks. The values are in `src/app/tokens.css`, once. The measurements follow Microsoft Fluent 2, which suits people who work in Excel. No component library is installed.

To change a look everywhere, change its value in `tokens.css`. A new value needs a reason that no existing one covers. `tests/app/tokens.test.ts` fails when a screen uses a size or color of its own.

## Sizes

| Rule | Value | Where |
|---|---|---|
| Corners | 4 px | Buttons, boxes, lists, cards, notices, labels |
| | 0 | Table cells and the sidebar |
| | Fully round | Count badges only |
| Spacing | 4, 8, 12, 16, 24 px | All padding, gaps and margins |
| Text | 12 px | Notes and map labels |
| | 14 px | Everything else, tables included |
| | 16 px | Section headings |
| | 20 px | Screen title |
| Heights | 32 px | Buttons, boxes and lists |
| | 28 px | Table rows. A row that holds buttons, boxes or labels is taller |
| Lines | 1 px | Borders. 2 px marks the selected cell and keyboard focus |

Widths are free, because they depend on the content.

## Layout

Every screen uses the same grid, so moving between steps shifts nothing.

- The sidebar is 232 px wide. Step symbols start at 24 px, step numbers at 48 px and step names at 64 px.
- Everything in the content area starts at the same left edge, 24 px from the sidebar. The study name in the top bar lines up with it.
- Padding of the page and of the side panel: 16 px above, 24 px at the sides and below. The side panel is 320 px, or 360 px on Pending.
- The title row is 32 px high, with the button for the next step at its right end. 16 px below it, or 8 px where a map or table follows.
- 24 px above a section, 8 px between its heading and its content.
- Tables have a full frame. Periods and movements get columns of equal width.
- Zoom buttons sit above the map at its right end. The map is above and the table below. The map gets lower in a short window, so the table stays in view.
- A sidebar item always opens its own screen, and the title names it. It never scrolls the same page.
- Each value is typed on one screen only. Other screens show it with a link to that screen.

## Colors

One job each. Don't use a color for a second meaning.

| Job | Name |
|---|---|
| Text, secondary text | `--ink`, `--muted` |
| Box borders, table lines | `--box-line`, `--table-line` |
| Page, gray areas | `--page`, `--gray` |
| Main button, links, selected cell | `--blue` |
| New, top bar only | `--new` on `--new-back` |
| Open, top bar only | `--open` on `--open-back` |
| Save, top bar only | `--ready` on `--ready-back` |
| Ready, peak hour | `--ready` on `--ready-back` |
| Missing value | `--missing` on `--missing-back` |
| Notice | `--ink` on `--notice-back`, with `--notice-edge` |
| Map roads, picked route | `--road`, `--picked` |
| Pavement and median, Lanes view only | `--pavement`, `--median` |
| Signal and stop sign symbols | Their real colors |

Never show a state by color alone. Say it in words too.

## Symbols

The symbols are Lucide icons, in `src/app/icons.tsx`. The same action has the same symbol on every screen.

- A symbol stands beside its label and never replaces it. Only the small remove buttons in table rows are a symbol alone.
- 16 px in buttons, tabs and the sidebar, 20 px in the screen title and where files are dropped.
- Peak hours, intersection names and text links have none.

## Wording

- Short labels, as in Synchro and Excel: `Peak hour`, `Growth rate`.
- No coaching sentences and no questions.
- An error says what is wrong and where.

## Parts

Use the shared parts in `src/app/parts.tsx` and the classes in `styles.css` before writing a new one. A part that a second screen needs moves to `parts.tsx`.
