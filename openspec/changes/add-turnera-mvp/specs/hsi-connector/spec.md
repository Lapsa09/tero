## Purpose

Defines the optional read-only integration with HSI: capability tiers, polling, anti-corruption mapping, least-privilege authorization, and isolation, so the queue works with or without HSI.

## ADDED Requirements

### Requirement: Read-only integration
The connector SHALL only read data from HSI. It MUST NOT create, modify, or delete records in HSI.

#### Scenario: No writes
- **WHEN** the connector synchronizes with HSI
- **THEN** it performs read operations only

#### Scenario: HSI unaffected by failure
- **WHEN** the connector fails
- **THEN** HSI continues to operate without changes from the connector

### Requirement: Per-efector activation
The connector SHALL be enabled or disabled per efector through configuration, and a disabled connector MUST NOT block queue operation.

#### Scenario: Connector disabled
- **WHEN** the connector is disabled for an efector
- **THEN** the queue operates from the staff console alone

#### Scenario: Isolated activation
- **WHEN** the connector is enabled for one efector
- **THEN** it does not read or affect any other efector

### Requirement: Capability tiers
The connector SHALL support three tiers: tier 0 (no HSI), tier 1 (appointment roster only), and tier 2 (full live queue). The system SHALL operate at the highest tier authorized for the efector.

#### Scenario: Tier 1 roster
- **WHEN** the efector authorizes tier 1
- **THEN** the connector reads the appointment roster and the console supplies live state

#### Scenario: Tier 2 live queue
- **WHEN** the efector authorizes tier 2
- **THEN** the connector reads the live queue state from HSI

#### Scenario: Tier 0
- **WHEN** the efector has no connector
- **THEN** the queue operates without HSI data

### Requirement: Resilient polling
The connector SHALL poll HSI at a configurable interval and SHALL tolerate transient failures with retry and backoff without losing queue state.

#### Scenario: Scheduled polling
- **WHEN** the connector is active
- **THEN** it reads HSI state at the configured interval

#### Scenario: Transient failure
- **WHEN** an HSI request times out
- **THEN** the connector retries with backoff and keeps the last known state

### Requirement: Anti-corruption mapping
External HSI data SHALL be mapped into the internal queue model, and internal behavior MUST NOT depend on HSI-specific field names or structures.

#### Scenario: Mapping to internal model
- **WHEN** the connector receives HSI data
- **THEN** it maps the data to the internal ticket and queue model

#### Scenario: Schema change isolation
- **WHEN** an HSI field or structure changes
- **THEN** only the connector mapping requires adjustment

### Requirement: Least-privilege authorization
The connector SHALL use credentials scoped to a single efector with read-only permissions, and MUST NOT access data from other efefctores.

#### Scenario: Scoped credentials
- **WHEN** the connector authenticates to HSI
- **THEN** it uses read-only credentials limited to its efector

#### Scenario: Cross-efector denial
- **WHEN** the connector attempts to read another efector's data
- **THEN** access is denied

### Requirement: Data minimization
The connector SHALL ingest only the fields needed for queue operation and notifications, and MUST NOT ingest clinical history, diagnoses, or sensitive clinical content.

#### Scenario: Minimal field set
- **WHEN** the connector reads a ticket
- **THEN** it ingests only identifiers, service, destination, timestamps, priority, and contact data needed for notifications

#### Scenario: Clinical content excluded
- **WHEN** HSI returns clinical history or diagnosis
- **THEN** the connector discards it and does not store it

### Requirement: Connector audit
The connector SHALL log each synchronization with source, timestamp, and outcome, without storing sensitive payloads.

#### Scenario: Sync logged
- **WHEN** the connector completes a synchronization
- **THEN** it records the efector, timestamp, and result

### Requirement: Degradation and reconciliation
If HSI is unavailable, the system SHALL continue at console-only behavior and SHALL reconcile state when HSI returns.

#### Scenario: HSI unavailable
- **WHEN** HSI cannot be reached
- **THEN** the queue continues from console events

#### Scenario: Reconciliation
- **WHEN** HSI becomes available again
- **THEN** the connector reconciles queue state without duplicating or dropping tickets
