import { and, eq } from 'drizzle-orm';
import { createDatabase } from './client.js';
import { efectores, resources, services, staffUsers, tenants, tickets } from './schema.js';
import { hashPassword } from '../auth/password.js';

const DEFAULT_PASSWORD = process.env.SEED_PASSWORD ?? 'Turnera123!';

async function main(): Promise<void> {
  const connectionString =
    process.env.DATABASE_URL ?? 'postgres://turnera:turnera@localhost:5433/turnera';
  const { db, pool } = createDatabase(connectionString);

  try {
    const [tenant] = await db
      .insert(tenants)
      .values({ name: 'Municipalidad de Ejemplo' })
      .onConflictDoNothing()
      .returning();

    const tenantRow =
      tenant ??
      (
        await db.select().from(tenants).where(eq(tenants.name, 'Municipalidad de Ejemplo')).limit(1)
      )[0];
    if (!tenantRow) throw new Error('could not create seed tenant');

    const [efector] = await db
      .insert(efectores)
      .values({
        tenantId: tenantRow.id,
        code: 'CAPS-CENTRO',
        name: 'CAPS Centro',
      })
      .onConflictDoNothing()
      .returning();

    const efectorRow =
      efector ??
      (
        await db
          .select()
          .from(efectores)
          .where(and(eq(efectores.tenantId, tenantRow.id), eq(efectores.code, 'CAPS-CENTRO')))
          .limit(1)
      )[0];
    if (!efectorRow) throw new Error('could not create seed efector');

    const serviceSeeds = [
      { name: 'Clínica médica', mode: 'scheduled' as const, grace: 900 },
      { name: 'Guardia', mode: 'guardia' as const, grace: 600 },
    ];
    for (const seed of serviceSeeds) {
      await db
        .insert(services)
        .values({
          tenantId: tenantRow.id,
          efectorId: efectorRow.id,
          name: seed.name,
          mode: seed.mode,
          defaultGraceSeconds: seed.grace,
        })
        .onConflictDoNothing();
    }

    for (const name of ['Consultorio 1', 'Consultorio 2', 'Enfermería']) {
      await db
        .insert(resources)
        .values({ tenantId: tenantRow.id, efectorId: efectorRow.id, name })
        .onConflictDoNothing();
    }

    const users = [
      { email: 'admin@turnera.local', role: 'admin' as const, efectorId: null },
      { email: 'recepcion@turnera.local', role: 'reception' as const, efectorId: efectorRow.id },
      { email: 'enfermeria@turnera.local', role: 'nurse' as const, efectorId: efectorRow.id },
      { email: 'medico@turnera.local', role: 'clinician' as const, efectorId: efectorRow.id },
    ];
    for (const user of users) {
      await db
        .insert(staffUsers)
        .values({
          tenantId: tenantRow.id,
          efectorId: user.efectorId,
          email: user.email,
          passwordHash: hashPassword(DEFAULT_PASSWORD),
          role: user.role,
        })
        .onConflictDoNothing();
    }

    const scheduledService = (
      await db
        .select()
        .from(services)
        .where(and(eq(services.efectorId, efectorRow.id), eq(services.name, 'Clínica médica')))
        .limit(1)
    )[0];
    const guardiaService = (
      await db
        .select()
        .from(services)
        .where(and(eq(services.efectorId, efectorRow.id), eq(services.name, 'Guardia')))
        .limit(1)
    )[0];
    const consultorio = (
      await db
        .select()
        .from(resources)
        .where(and(eq(resources.efectorId, efectorRow.id), eq(resources.name, 'Consultorio 1')))
        .limit(1)
    )[0];

    if (scheduledService) {
      const now = new Date();
      await db
        .insert(tickets)
        .values([
          {
            tenantId: tenantRow.id,
            efectorId: efectorRow.id,
            serviceId: scheduledService.id,
            code: 'T-DEMO',
            mode: 'scheduled',
            status: 'waiting',
            patientName: 'Paciente Demo',
            patientDocument: '30000001',
            scheduledAt: now,
            checkedInAt: now,
            remoteWaiting: true,
            contactPhone: '+5491100000001',
            contactChannel: 'whatsapp',
          },
          {
            tenantId: tenantRow.id,
            efectorId: efectorRow.id,
            serviceId: scheduledService.id,
            code: 'T-DEM2',
            mode: 'scheduled',
            status: 'waiting',
            patientName: 'Paciente Dos',
            patientDocument: '30000002',
            scheduledAt: new Date(now.getTime() + 15 * 60 * 1000),
            checkedInAt: now,
          },
        ])
        .onConflictDoNothing();
    }

    if (guardiaService) {
      const now = new Date();
      await db
        .insert(tickets)
        .values([
          {
            tenantId: tenantRow.id,
            efectorId: efectorRow.id,
            serviceId: guardiaService.id,
            resourceId: consultorio?.id ?? null,
            code: 'G-DEMO',
            mode: 'guardia',
            status: 'waiting',
            patientName: 'Paciente Guardia',
            patientDocument: '30000003',
            priority: 3,
            checkedInAt: now,
          },
        ])
        .onConflictDoNothing();
    }

    console.log('Seed complete.');
    console.log(`  tenant:   ${tenantRow.name}`);
    console.log(`  efector:  ${efectorRow.name} (${efectorRow.code})`);
    console.log(`  login:    admin@turnera.local / ${DEFAULT_PASSWORD}`);
  } finally {
    await pool.end();
  }
}

void main();
