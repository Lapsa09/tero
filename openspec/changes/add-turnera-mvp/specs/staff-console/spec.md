## Purpose

Defines the minimal-friction staff interface that records live queue state — check-in, call, attendance, absence, and triage — for efefctores where HSI or another system does not provide it.

## ADDED Requirements

### Requirement: One-tap call
The console SHALL let an authorized staff user call the next eligible ticket with a single action, without navigating to another screen.

#### Scenario: Single action calls next
- **WHEN** staff triggers the call action
- **THEN** the next eligible ticket is called and the destination is shown

#### Scenario: Eligibility by mode
- **WHEN** the queue is in guardia mode
- **THEN** the call action selects the highest-priority eligible ticket

### Requirement: Patient check-in
The console SHALL support checking in a patient by scanning a QR code, entering a ticket number, or searching by name or document, and SHALL mark the patient as present.

#### Scenario: QR check-in
- **WHEN** staff scans a valid patient QR
- **THEN** the matching ticket is marked present and enters the queue

#### Scenario: Unknown code
- **WHEN** staff scans a code that does not match a ticket
- **THEN** the console shows an error and does not create a ticket

### Requirement: Attendance and absence
The console SHALL let staff mark a called ticket as attended or absent, and absence SHALL trigger the queue's absence policy.

#### Scenario: Mark attended
- **WHEN** staff marks a called ticket as attended
- **THEN** the ticket is closed and the queue advances

#### Scenario: Mark absent
- **WHEN** staff marks a called ticket as absent
- **THEN** the queue applies the configured absence policy for the mode

### Requirement: Triage assignment
The console SHALL let authorized nursing staff assign or update a triage priority in guardia mode. Staff without the triage permission MUST NOT change priority.

#### Scenario: Nurse assigns priority
- **WHEN** a nurse assigns a triage priority to a waiting ticket
- **THEN** the ticket's position is recalculated

#### Scenario: Unauthorized change
- **WHEN** a user without triage permission attempts to change priority
- **THEN** the console denies the action

### Requirement: Destination selection
The console SHALL let the caller select the consultorio or resource that is calling, and the selected destination SHALL be included in the patient notification.

#### Scenario: Destination included
- **WHEN** staff calls a ticket for consultorio 3
- **THEN** the patient notification and the public screen show consultorio 3

### Requirement: Role-based access
The console SHALL enforce distinct permissions for reception, nursing, and clinician roles.

#### Scenario: Reception cannot triage
- **WHEN** a reception user opens a guardia queue
- **THEN** triage actions are unavailable

### Requirement: Operator audit
Every queue state change made through the console SHALL record the operator, the action, and the timestamp.

#### Scenario: Audit entry
- **WHEN** staff calls a ticket
- **THEN** an audit entry records who called it and when

### Requirement: Local operation during outages
The console SHALL continue to check in, call, and close tickets when the external connector or internet is unavailable, and SHALL queue changes for later synchronization.

#### Scenario: Connector unavailable
- **WHEN** the external connector is unreachable
- **THEN** the console keeps operating and marks changes as pending synchronization

#### Scenario: Synchronization on recovery
- **WHEN** connectivity returns
- **THEN** pending changes are synchronized without duplicating calls
