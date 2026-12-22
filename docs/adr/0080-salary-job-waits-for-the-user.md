# 0080: The daily salary job waits for the user to log the salary

Date: 2026-12-22. Status: accepted (Ashok). Changes what ADR 0066 says about the job closing a finished cycle.

## Decision

- The job never books a salary and never treats a planned salary as paid.
- A salary cycle ends when the next salary is logged. The job leaves it open past its end date, because entries made before the salary is logged belong to the old cycle.
- A calendar month that is over moves on only if its salary was logged.

## Why

The job used to add a "Monthly Salary" entry once the date passed. A late or changed salary then showed money that was not there, and a salary the user had deleted came back the next day.

The job never ran on Vercel, because the user routes answered 401 first. Its route now comes before them and still needs `CRON_SECRET`.
