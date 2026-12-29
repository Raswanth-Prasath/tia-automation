# TIA / Synchro automation: features

The only list of features for this software.

**Aim:** automate the calculations between raw data and Synchro. Raw data in, Synchro merge files out, results back. It does not replace Synchro, SIDRA or VISSIM.
**Scope:** works for any traffic impact study, corridor study or Synchro network. No project names, client data or location-specific logic in this file or the code.

**v1 goal:** ship by Mar 31, 2027 and use it on a live study.
**v1 test:** does it remove typing, copying or rework between the counts and Synchro? If not, it goes in Later.

## Rules
- New ideas go in Inbox, one line each. Sort it once a week.
- After v1 is locked, adding a feature means moving one out.
- Claude builds only from v1, top to bottom.

## Inbox (unsorted)
- User login, needed before anyone else gets the tool. ITE values only for approved accounts, and everyone else types trips and pass-by.
- Map view: one volume label for each movement, such as `AM (Mid-Day) [PM] {Saturday}`, with each peak period switched on or off. Sunday and school peak marks to confirm.
- Diverted trips: cars already on nearby roads that change route to visit the site, handled apart from pass-by.
- SIDRA export: write each scenario's volumes into SIDRA's own VOLUMES Excel Utility, one intersection at a time. Import into SIDRA not tested yet.

## v1 (build in this order)
| # | Feature | Done when | Status |
|---|---|---|---|
| 1 | Read Synchro combined UTDF CSV, one network per year | Unchanged file round trip is byte-identical | Done. Works on a file saved by Synchro 12 |
| 2 | Read 15-minute turning counts from the tool's own Excel template | Peak hour (common or individual), PHF, truck % and peds match the reference workbook | Written, with the Setup and Counts screens. Matches one workbook; needs a second network |
| 3 | Assumptions in one place, each with a source and confirmed / to confirm | No calculation input is typed anywhere else | The list is written, with a source and a confirmation for each assumption, and is printed in the calculation report. The screen to type sources needs a mockup first |
| 4 | Volume engine: count, balancing (option), new driveways without a count, growth by future year, developments by phase and land use code, trips typed or generated from the user's ITE file, pass-by and internal capture typed or automatic from the user's ITE and NCHRP 684 files, construction traffic (option), No Build, access change, Build | Every movement matches the reference workbooks on two different networks | Written up to the scenario volumes. Matches one workbook on every movement; needs a second network. Trips from the user's ITE file are calculated in the code but hidden on the screens for now, so trips are typed or pasted |
| 5 | Trip routing on any network, with manual override per route | Trips in = trips out at every node, apart from driveways and gateways | Written, with the Trip distribution screen: % by road takes the shortest route, or the engineer picks a route on the map, with a U-turn where an intersection is picked as the place to turn around. Trips that leave one intersection must arrive at the next one, or the files stop |
| 6 | Access changes: blocked turns rerouted through a U-turn | U-turns are added to the left turn in Synchro | Written, in Build and from a chosen year. Stops if the U-turn has no left turn lane |
| 7 | Write merge files: one per scenario and peak hour, chosen records only | File merges into Synchro with no manual edits | Written: volume, PHF, truck % and pedestrians. U-turns join the left turn if it has a lane. Without one, counted U-turns go to the through movement and are listed, and other U-turns stop the file. Matches one workbook on every scenario, except counted U-turns on approaches without that lane. Merged into Synchro 12 once, and every value landed |
| 8 | Out-of-date tracking | Changing an input flags only the files whose volumes changed | Written on the Export screen, by comparing each file with the last export |
| 9 | Checks, each year against its own network | No check compares a future year with today's network | Written: cars between neighboring intersections, turns on roads with 0 lanes, and Build turns lower than No Build. Shown in the calculation report |
| 10 | Read Synchro .txt reports: LOS, delay, 95% queue. Signals need two reports: HCM 7th and Lanes, Volumes, Timings (HCM has no 95% queue) | Every value matches the report it came from; an unreadable or missing intersection stops the import | Written, with the Results screen: No Build beside Build, an LOS target, queues against storage, and a check of the report's volumes against the exported file. Matches every value of the signal and two-way stop samples. All-way stops follow the row names of a published report and need a real `.txt` sample. Roundabouts are not read and stop the import |
| 10b | One method per intersection: HCM 7th where every scenario has it, otherwise Synchro's own delay and LOS for all scenarios. No note needed in the report; the tool still shows which was used | No Build and Build never mix methods at one intersection | Written. The Results screen shows the method under each intersection |
| 11 | Simple UI with a Table / Map switch (only after #4 passes) | A full study runs without touching code | Written: To do (every open problem in one place, fixed there where possible, with the number of files it blocks), Trip generation, Scope (study intersections, study years, agency limits, counts to order), Setup, Counts, Growth and PHF, Trip distribution, Volumes, a read-only Lanes view of one intersection, Export (merge checklist, improvement scenarios), Results. Rules in `DESIGN.md`. Not in the screens: automatic pass-by and internal capture, balancing, rounding to 5, construction traffic |
| 12 | Calculation report for the study appendix: every input with its source, and each step from counts to scenario volumes. Readable, aligned tables. The user picks Letter or A4, and portrait or landscape | An engineer can check every volume by hand from the report alone | Written, with a button on Export that opens the print window. Needs a check by hand |

## Next, right after v1
- **Compare with Synchro:** export a scenario after merging and confirm the volumes landed in the right one.
- **What to look at:** list where LOS misses the target or the queue is longer than the lane, with ideas to test. The engineer decides.
- **Start a new Synchro network from OSM:** draft speeds and through lanes, engineer checks each road, lane width defaults to 12 ft, then write one combined file to open in Synchro. See Synchro facts below.
- **Report tables:** LOS and volume tables for Word, volume figures for CAD.
- **Two-way stop quick check:** estimate HCM 7th delay, LOS and queue before running Synchro. Screening only, not for the report.

## Later
- **Read vendor count files.** Their layout changes by city, county and state. Until then, engineers copy the counts into the template.
- **Shared ITE data:** ITE values for more than one person. Confirm the ITE license first and keep the data out of Git.
- **Signal warrants, turn lanes and storage:** use the same volumes.
- **Agency rules stored as data:** National > State > County > City.
- **Read PDF reports,** only if .txt is not available.
- **Lane editor and side-by-side options.** Synchro stays the place to draw lanes for now.
- **SIDRA and VISSIM exports.**
- **Research: HCM 7th and NEMA phasing.** Find which phasing setups make the HCM report fail, and whether the tool can warn before the run.

## Never
- Calculate reported delay or LOS. Synchro does that.
- Decide distribution percentages or turn bay geometry. The engineer does that.
- Use AI inside the calculations.
- Fill a missing speed or lane with a silent guess.

## Synchro facts (from our Synchro 12 tests and the Synchro guides)
- **Open, not Merge, creates a network.** File > Open, type Comma Delimited. Merge only updates nodes that already exist (from the guides, not tested).
- **A combined CSV written outside Synchro opens** with nodes, links, lanes, street names and volumes. Tested on a small made-up network and a full-size one.
- **The CSV has no map location.** Synchro puts 0,0 on its own default spot, so the aerial is wrong until the location is set in Synchro.
- **A network far from 0,0 opens out of view.** Center new networks on 0,0. Never move an existing network's coordinates, or it will not match its aerial.
- **Merge files do not need coordinates,** so none of this affects the scenario files.
- **Timing, phases and storage survive opening.** A full-size combined CSV opened in Synchro 12 and saved again was the same, except for `SatFlowRTOR` at two unsignalized intersections.
- **A left or right turn with 0 lanes is not lost.** In a file saved by Synchro 12, its volume is counted in the lane group of the movement next to it.
- **Merge changes only what the file holds.** After a merge in Synchro 12, every volume, PHF, truck % and pedestrian value matched the file, and those rows stayed the same at intersections where the file had none. Geometry and timing settings stayed the same, apart from one leg below. Synchro recalculated its own results, such as flows and actual green times.
- **A volume on a turn into a closed leg can change the network.** After the merge, a leg with 0 lanes leaving the intersection had 1. One vehicle on the turn into it is the likely cause.
- **Still to confirm:** zones. The combined CSVs seen so far have no zone column.

## Done
- Tested that Synchro can open a network written by the tool (Dec 22, 2026)
