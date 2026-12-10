---
"@paprel/embed-accounting": patch
"@paprel/embed-reports": patch
---

Components load their data once when they first render; they used to request it twice. Re-attaching an element that has already rendered still reloads it. On narrow screens, the paired queue keeps the action band between the bank line and the record.
