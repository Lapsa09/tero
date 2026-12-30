## Purpose

Defines the install-free patient channel: QR and PWA access, staged notifications over WhatsApp or web, companion contact, and accessibility fallbacks so no patient is excluded.

## ADDED Requirements

### Requirement: Install-free patient access
Patients SHALL access their ticket status through a link or QR code without installing an application or creating an account.

#### Scenario: Open from QR
- **WHEN** a patient scans the QR code on their turno
- **THEN** a web page shows their ticket status without requiring an install

#### Scenario: No account required
- **WHEN** a patient opens the link for the first time
- **THEN** the system shows the ticket status without registration

### Requirement: Optional participation
The patient channel SHALL be optional. A patient who does not have a device or does not opt in MUST remain in the queue and MUST be called through the traditional channel.

#### Scenario: Patient without a device
- **WHEN** a patient checks in without providing a contact
- **THEN** the ticket remains in the queue and is called by name or public screen

#### Scenario: Patient opts out
- **WHEN** a patient declines digital notifications
- **THEN** the system stops digital messages and keeps the traditional call

### Requirement: Staged notifications for scheduled mode
In scheduled mode, the system SHALL send staged notifications: an early estimate, a get-ready warning, and a turn call that includes the destination.

#### Scenario: Stages in order
- **WHEN** a scheduled ticket approaches its turn
- **THEN** the patient receives the estimate, then the get-ready warning, then the turn call in that order

#### Scenario: Turn call includes destination
- **WHEN** the turn call is sent
- **THEN** it includes the consultorio or destination

### Requirement: Guardia notifications
In guardia mode, notifications SHALL include the triage priority status and an approximate wait range, and MUST NOT encourage the patient to leave the vicinity.

#### Scenario: Guardia message
- **WHEN** a guardia patient receives a status notification
- **THEN** the message states the priority status and asks the patient to stay nearby

#### Scenario: Repeated call
- **WHEN** a guardia patient does not respond to the first call
- **THEN** the system repeats the call at a configured interval and, if the last repeat goes unanswered, escalates to staff

#### Scenario: Escalation leaves the decision to staff
- **WHEN** an unanswered guardia call is escalated
- **THEN** the console alerts staff, and the ticket stays called until a person acts on it

#### Scenario: On-my-way does not cancel the escalation
- **WHEN** a called guardia patient confirms they are on their way but does not arrive
- **THEN** the system stops repeating the call but still escalates to staff

### Requirement: Companion contact
Check-in SHALL allow capturing a contact number that may belong to a companion, and notifications SHALL be sent to that contact when provided.

#### Scenario: Companion receives notifications
- **WHEN** a companion's number is captured at check-in
- **THEN** notifications for that ticket are sent to the companion's number

### Requirement: On-my-way confirmation
The patient SHALL be able to confirm that they are on their way, and the confirmation SHALL start or extend the grace protection for that ticket.

#### Scenario: Confirmation protects the turn
- **WHEN** a patient confirms they are on their way
- **THEN** the grace window is applied according to the queue policy

#### Scenario: No confirmation
- **WHEN** a patient does not confirm and does not respond to the call
- **THEN** the absence policy applies

### Requirement: Public screen with non-identifying ticket
The system SHALL display called tickets on a public screen using a non-identifying identifier such as a ticket number or patient-chosen alias, and MUST NOT display diagnosis or clinical information.

#### Scenario: Screen shows ticket and destination
- **WHEN** a ticket is called
- **THEN** the public screen shows the ticket identifier and the destination

#### Scenario: Screen hides clinical data
- **WHEN** the public screen renders a called ticket
- **THEN** it does not show diagnosis, reason for visit, or full clinical details

### Requirement: Traditional call always available
The traditional name or verbal call SHALL remain available for every ticket regardless of the digital channel.

#### Scenario: Traditional call
- **WHEN** staff call a ticket verbally
- **THEN** the ticket is called even if digital notifications are enabled

### Requirement: Channel fallback and delivery status
If a notification channel fails, the system SHALL fall back to another channel or to the traditional call, and SHALL record the delivery status for each attempt.

#### Scenario: Channel failure
- **WHEN** a WhatsApp message cannot be delivered
- **THEN** the system attempts the fallback channel and records the failure

#### Scenario: Delivery recorded
- **WHEN** a notification is sent
- **THEN** the system records the channel and delivery status

### Requirement: Scoped patient link
A patient link SHALL grant access only to that patient's ticket and MUST NOT expose other patients' data.

#### Scenario: Scoped access
- **WHEN** a patient opens their ticket link
- **THEN** the system shows only that ticket's data

#### Scenario: Invalid or expired link
- **WHEN** a link is invalid or expired
- **THEN** the system denies access without revealing ticket data
