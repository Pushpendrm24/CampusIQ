# CampusIQ sample import files

> **These files are fictional.** Every course code, course title, instructor
> name and number was invented to exercise the import wizard. Nothing here is
> an IIT Kanpur record, and none of it should be treated as verified data.

| File | What it demonstrates |
| --- | --- |
| `offerings_sample.csv` | Wide-format grade columns, multiple instructors, two semesters. |
| `offerings_sample.xlsx` | Same rows plus a "Read me first" sheet. |
| `courses_sample.csv` / `.xlsx` | The `courses` import type. |
| `professors_sample.csv` / `.xlsx` | The `professors` import type. |

## Try the wizard safely

1. Open **Data** → **Import**.
2. Upload `offerings_sample.csv`.
3. Choose **Offerings**, accept the detected mapping, and leave
   **Import as demo data** on if you only want a sandbox, or import as real
   data and revert afterwards.
4. Review the preview: every row should be valid, with warnings only for the
   blank AGP column (CampusIQ computes AGP from grade counts).
5. Commit, inspect the created courses/professors, then use
   **Import history → Revert** to undo the whole batch.

The sample grade counts deliberately sum exactly to `students_graded`, so
grade reconciliation is not required. To test error handling, edit a count so
the total no longer matches and watch the preview explain what is wrong.

## Regenerating

```bash
.venv/bin/python samples/generate_samples.py
```

The generator lives in `generate_samples.py` and asserts that the grade totals
match before writing the files.
