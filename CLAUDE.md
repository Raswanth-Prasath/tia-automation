# TIA automation

Prepares traffic impact study volumes for every scenario and peak hour, sends them to Synchro as UTDF files, and reads the results back. The user is a traffic engineer who checks the results in Synchro.

## Rules
- `FEATURES.md` is the only feature list. Build only from v1, top to bottom. Put new ideas in its Inbox and don't build them.
- The tool must work for any study. Never put project names, client data or location-specific values in code, tests, docs or commit messages. Anything that varies by study or agency is an input.
- Real studies stay in `reference_studies/`, which Git ignores. Never use `git add -f` on a data file. Test data in `tests/fixtures/` must be made up, not a renamed or trimmed real study.
- Get the calculations right before building screens. A calculation is done when it matches finished studies on at least two different networks. If a check looks wrong, stop and show why instead of changing the expected answer.
- Flag missing or unreadable values. Never guess them or fill them with a silent default.
- Screens follow `DESIGN.md`. Sizes and colors come from `src/app/tokens.css`, never typed into a screen.
- Synchro calculates every reported LOS, delay and queue. This tool only reads them.

## Movement order
- UTDF: NBL, NBT, NBR, SBL, SBT, SBR, EBL, EBT, EBR, WBL, WBT, WBR
- Synchro `.txt` reports start with EBL instead, leave out movements an intersection doesn't have, and add diagonal ones such as SWT at skewed intersections.
- Always match movements by the header name, never by column position. A mix-up gives believable volumes on the wrong movement.
- Classify turns with `Up Node` and `Dest Node` in the UTDF Lanes section. Angles fail at skewed intersections.

## Synchro behavior
- File > Open on a combined CSV creates a network. Merge only updates nodes that already exist, and it goes into whichever scenario is active.
- Add U-turns to the left turn in the volumes sent to Synchro. If the approach has no left turn lane, add counted U-turns to the through movement and list them. Any other U-turn there stops the file.
- Signals need two reports. HCM 7th gives delay and LOS but only a 50% queue. The 95% queue comes from Lanes, Volumes, Timings.
- Two-way stop reports give the 95% queue in vehicles. Multiply by 25 ft.
- HCM 7th gives no result for some signals, such as non-NEMA phasing or approach speeds outside 25 to 55 mph. Use Synchro's own delay and LOS for that intersection in every scenario, so No Build and Build never mix methods.
