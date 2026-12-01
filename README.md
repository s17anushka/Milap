# Milap — Voice-First Employment Marketplace

> **Ek awaaz mein kaam, aur kaam ke baad poora paisa.**

Milap is a voice-first employment marketplace designed to connect daily-wage workers with employers through natural voice interactions in Hindi, Hinglish, and English.

The platform simplifies job discovery, job posting, worker matching, and payment-related accountability through a conversational interface.

Instead of relying on traditional forms and text-heavy workflows, Milap enables users to interact with the marketplace using speech, with keypad and text-based alternatives.

---

## 1. Problem Statement

India's informal workforce faces significant barriers when accessing digital employment platforms.

- Workers often depend on labour chowks and personal contacts to find daily work.
- Conventional job platforms require typing, navigation, and digital literacy.
- Wage agreements are frequently verbal, creating challenges in payment accountability.
- Employers face difficulties finding available and reliable workers quickly.
- Workers have limited mechanisms to report payment-related issues.

Milap addresses these challenges through an accessible, voice-first employment workflow.

## 2. Core Concept

Milap operates as a shared marketplace with two distinct user roles.

| Role | Primary Function |
|---|---|
| Employer | Post jobs and manage worker confirmations |
| Worker | Discover available jobs and accept opportunities |

Both roles interact with the same backend and marketplace data while accessing role-specific interfaces.

### Employer Workflow

1. Select the Employer role.
2. Initiate a voice conversation.
3. Provide job details such as trade, location, duration, wage, and worker count.
4. Confirm the collected information.
5. Create a job listing.
6. Track worker confirmations and remaining vacancies.

### Worker Workflow

1. Select the Worker role.
2. Initiate a voice conversation.
3. Provide work preferences such as trade and location.
4. Discover available opportunities.
5. Review wage, location, and employer information.
6. Accept a suitable job.
7. Participate in payment check-ins and report payment-related issues.

---

## 3. System Architecture

Milap follows a lightweight client-server architecture.

```text
                 USER
                  |
          Voice / Text Input
                  |
                  v
        +---------------------+
        |    Frontend UI      |
        |  HTML / CSS / JS    |
        +---------------------+
                  |
                  v
        +---------------------+
        | Speech Recognition  |
        | Web Speech API      |
        +---------------------+
                  |
                  v
        +---------------------+
        |    NLU Layer        |
        | Intent & Entity     |
        | Extraction          |
        +---------------------+
                  |
                  v
        +---------------------+
        | Conversation Engine |
        | Dialog State        |
        | Management           |
        +---------------------+
                  |
                  v
        +---------------------+
        | Flask REST Backend  |
        +---------------------+
                  |
          +-------+-------+
          |               |
          v               v
      Job Matching    Payment &
      & Management    Trust Records
          |               |
          +-------+-------+
                  |
                  v
        +---------------------+
        |     SQLite DB       |
        +---------------------+
---

