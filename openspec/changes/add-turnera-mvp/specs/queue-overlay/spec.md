## Purpose

Defines the multi-efector queue model, the two queue modes (scheduled appointments and walk-in emergency), the ticket lifecycle, ETA estimation, absence/grace policies, and management metrics, independent of any UI or backend technology.

## ADDED Requirements

### Requirement: Efector-scoped queues
The system SHALL scope every queue to exactly one efector (health establishment) and MUST NOT expose one tenant's queue data to another tenant.

#### Scenario: Queue belongs to one efector
- **WHEN** a queue is created
- **THEN** it is associated with exactly one efector and one tenant

#### Scenario: Cross-tenant isolation
- **WHEN** a user from tenant A requests queue data
- **THEN** the system returns only tenant A's efector data

### Requirement: Two queue modes
The system SHALL support two queue modes: scheduled appointments (turnos) and walk-in emergency (guardia). The mode SHALL determine ordering, estimation, and absence policy.

#### Scenario: Scheduled mode
- **WHEN** a queue operates in scheduled mode
- **THEN** tickets are ordered by appointment time and arrival, and an ETA range is produced

#### Scenario: Guardia mode
- **WHEN** a queue operates in guardia mode
- **THEN** tickets are ordered by triage priority and not by arrival time

### Requirement: Ticket lifecycle
A ticket SHALL move through the states waiting, called, in-attention, attended, and absent. The system SHALL reject transitions that are not allowed by the queue mode.

#### Scenario: Call a waiting ticket
- **WHEN** staff calls the next waiting ticket
- **THEN** the ticket transitions to called and records the destination

#### Scenario: Close an attendance
- **WHEN** staff marks a called or in-attention ticket as attended
- **THEN** the ticket transitions to attended and the turn is closed

#### Scenario: Invalid transition
- **WHEN** a transition is requested that the queue mode does not allow
- **THEN** the system rejects it and keeps the previous state

### Requirement: Triage priority in guardia
In guardia mode, each ticket SHALL have a triage priority. Higher-priority tickets MUST be called before lower-priority tickets, and a re-triage SHALL update the ticket's position.

#### Scenario: Higher priority jumps the queue
- **WHEN** a high-priority ticket is waiting alongside lower-priority tickets
- **THEN** the high-priority ticket is called first

#### Scenario: Re-triage changes position
- **WHEN** authorized staff changes a ticket's triage priority
- **THEN** the ticket's queue position is recalculated immediately

### Requirement: ETA estimation for scheduled mode
In scheduled mode, the system SHALL produce an estimated time range with a confidence indicator, and SHALL re-estimate after each queue movement.

#### Scenario: Initial estimate
- **WHEN** a ticket enters a scheduled queue
- **THEN** the system produces an ETA range based on live queue progress and historical service durations

#### Scenario: Re-estimation
- **WHEN** a ticket is called or closed
- **THEN** the system recalculates the ETA for remaining tickets

### Requirement: Absence and grace policy
The system SHALL apply a configurable grace period after a call. In scheduled mode, an absent ticket MUST be rescheduled without irreversibly losing the turn. In guardia mode, an absent ticket MUST return to triage instead of the back of the queue.

#### Scenario: Scheduled absence
- **WHEN** a called ticket is not attended within the grace period in scheduled mode
- **THEN** the ticket is marked absent and offered a new turn

#### Scenario: Guardia absence
- **WHEN** a called ticket is not attended within the grace period in guardia mode
- **THEN** the ticket returns to triage for reassessment

### Requirement: Occupancy visibility
The system SHALL expose the current number of waiting tickets per queue and efector so staff can observe waiting-room occupancy.

#### Scenario: Waiting count
- **WHEN** staff or an authorized dashboard requests a queue's status
- **THEN** the system returns the current waiting count and the oldest waiting time

### Requirement: Management metrics
The system SHALL record and expose, per efector, service, and period: average waiting time, percentage of tickets where the patient opted for remote waiting, and no-show rate.

#### Scenario: Metrics for a period
- **WHEN** an authorized user requests metrics for a date range
- **THEN** the system returns the three indicators for that range

#### Scenario: Remote-wait recorded
- **WHEN** a patient opts into remote waiting and is notified
- **THEN** the system records that the ticket used remote waiting

### Requirement: Tier-agnostic operation
The queue SHALL operate with or without an external connector. When no connector is active, the staff console SHALL be the source of live queue state.

#### Scenario: No external connector
- **WHEN** no external connector is configured for an efector
- **THEN** the queue operates from console events alone

#### Scenario: External connector active
- **WHEN** an external connector is active
- **THEN** the system merges external state with console events according to the configured tier
