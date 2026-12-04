import request from 'supertest';
import { createTestApp, createUser, resetUsers, TestCtx } from '../../test/helpers';

describe('Members and masters (e2e)', () => {
  let ctx: TestCtx;
  const api = () => request(ctx.app.getHttpServer());
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  let n = 0;
  // Unique, valid mobile per call so tests never collide.
  const mobile = () => `8${String(100000000 + ++n * 7).padStart(9, '0')}`;

  const newMember = async (over: Record<string, unknown> = {}) => {
    const res = await api()
      .post('/api/v1/members')
      .set(as('admin'))
      .send({ name: 'Test Member', mobileNumber: mobile(), joiningDate: '2026-01-01', ...over })
      .expect(201);
    return res.body as { id: string; memberCode: string; mobileNumber: string; master: { id: string } | null; isMaster: boolean };
  };

  const login = async (m: string, password = 'Password123!') =>
    (await api().post('/api/v1/auth/login').send({ mobile: m, password }).expect(200)).body.accessToken as string;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetUsers(ctx.prisma);
    await createUser(ctx, { mobile: '9300000001', roles: ['ADMIN'] });
    tokens.admin = await login('9300000001');
  });
  afterAll(async () => {
    await resetUsers(ctx.prisma);
    await ctx.app.close();
  });

  describe('create / read / update', () => {
    it('creates a member with a generated sequential code and audits it', async () => {
      const a = await newMember({ name: 'Asha Rao' });
      const b = await newMember({ name: 'Bhavin Shah' });
      expect(a.memberCode).toMatch(/^M\d{4}$/);
      expect(Number(b.memberCode.slice(1))).toBe(Number(a.memberCode.slice(1)) + 1);
      const rows = await ctx.prisma.auditLog.findMany({ where: { recordId: a.id, action: 'member.create' } });
      expect(rows).toHaveLength(1);
    });

    it('validates input', async () => {
      const res = await api().post('/api/v1/members').set(as('admin')).send({ name: 'X', mobileNumber: '123', joiningDate: 'nope' }).expect(400);
      expect(res.body.error.code).toBe('validation_failed');
      expect([...new Set(res.body.error.details.map((d: { field: string }) => d.field))].sort()).toEqual(['joiningDate', 'mobileNumber', 'name']);
    });

    it('rejects a duplicate mobile number and a duplicate member code', async () => {
      const a = await newMember({ memberCode: 'DUP-1' });
      const dupMobile = await api().post('/api/v1/members').set(as('admin')).send({ name: 'Other Person', mobileNumber: a.mobileNumber, joiningDate: '2026-01-01' }).expect(409);
      expect(dupMobile.body.error.code).toBe('mobile_in_use');
      const dupCode = await api().post('/api/v1/members').set(as('admin')).send({ name: 'Other Person', mobileNumber: mobile(), joiningDate: '2026-01-01', memberCode: 'DUP-1' }).expect(409);
      expect(dupCode.body.error.code).toBe('member_code_in_use');
    });

    it('updates a member, records before/after in the audit log, and keeps the login mobile in sync', async () => {
      const m = await newMember({ name: 'Old Name' });
      const loginMobile = m.mobileNumber;
      await api().post('/api/v1/users').set(as('admin')).send({ memberId: m.id, mobileNumber: loginMobile, temporaryPassword: 'TempPass123', roles: ['GENERAL_MEMBER'] }).expect(201);
      const newMobile = mobile();
      const res = await api().put(`/api/v1/members/${m.id}`).set(as('admin')).send({ name: 'New Name', mobileNumber: newMobile }).expect(200);
      expect(res.body).toMatchObject({ name: 'New Name', mobileNumber: newMobile, hasLogin: true });
      const user = await ctx.prisma.user.findFirstOrThrow({ where: { memberId: m.id } });
      expect(user.mobileNumber).toBe(newMobile);
      const audit = await ctx.prisma.auditLog.findFirstOrThrow({ where: { recordId: m.id, action: 'member.update' } });
      expect(audit.before).toMatchObject({ name: 'Old Name' });
      expect(audit.after).toMatchObject({ name: 'New Name' });
    });

    it('there is no delete endpoint for members', async () => {
      const m = await newMember();
      await api().delete(`/api/v1/members/${m.id}`).set(as('admin')).expect(404);
    });
  });

  describe('searching and paging', () => {
    it('searches by name, code or mobile, filters by status and paginates', async () => {
      const tag = `Zed${Date.now() % 100000}`;
      const created = [];
      for (let i = 0; i < 3; i++) created.push(await newMember({ name: `${tag} Person${i}` }));
      const byName = await api().get(`/api/v1/members?q=${tag}`).set(as('admin')).expect(200);
      expect(byName.body.meta.total).toBe(3);
      const byMobile = await api().get(`/api/v1/members?q=${created[1].mobileNumber}`).set(as('admin')).expect(200);
      expect(byMobile.body.data).toHaveLength(1);
      const page = await api().get(`/api/v1/members?q=${tag}&pageSize=2&page=2`).set(as('admin')).expect(200);
      expect(page.body.data).toHaveLength(1);
      expect(page.body.meta).toMatchObject({ page: 2, pageSize: 2, total: 3 });
      await api().post(`/api/v1/members/${created[0].id}/deactivate`).set(as('admin')).expect(200);
      const active = await api().get(`/api/v1/members?q=${tag}&status=ACTIVE`).set(as('admin')).expect(200);
      expect(active.body.meta.total).toBe(2);
    });
  });

  describe('master relationships', () => {
    it('assigns a master at creation and records the relationship history', async () => {
      const master = await newMember({ name: 'Master One' });
      const m = await newMember({ masterMemberId: master.id });
      expect(m.master?.id).toBe(master.id);
      const detail = (await api().get(`/api/v1/members/${m.id}`).set(as('admin')).expect(200)).body;
      expect(detail.relationships).toHaveLength(1);
      expect(detail.relationships[0]).toMatchObject({ effectiveFrom: '2026-01-01', effectiveTo: null });
      const asMaster = (await api().get(`/api/v1/members/${master.id}`).set(as('admin')).expect(200)).body;
      expect(asMaster.isMaster).toBe(true);
    });

    it('rejects making a member their own master, in the API and in the database', async () => {
      const m = await newMember();
      const res = await api().put(`/api/v1/members/${m.id}/master`).set(as('admin')).send({ masterMemberId: m.id, effectiveFrom: '2026-02-01' }).expect(422);
      expect(res.body.error.code).toBe('self_master');
      await expect(ctx.prisma.$executeRaw`UPDATE members SET master_member_id = id WHERE id = ${m.id}::uuid`).rejects.toThrow();
    });

    it('reassigns a master, closes the old relationship and keeps the history', async () => {
      const m1 = await newMember({ name: 'Master A' });
      const m2 = await newMember({ name: 'Master B' });
      const member = await newMember({ masterMemberId: m1.id });
      const res = await api().put(`/api/v1/members/${member.id}/master`).set(as('admin')).send({ masterMemberId: m2.id, effectiveFrom: '2026-06-01' }).expect(200);
      expect(res.body.master.id).toBe(m2.id);
      expect(res.body.relationships).toHaveLength(2);
      const [current, previous] = res.body.relationships;
      expect(current).toMatchObject({ effectiveFrom: '2026-06-01', effectiveTo: null });
      expect(previous).toMatchObject({ effectiveFrom: '2026-01-01', effectiveTo: '2026-06-01' });
      expect(previous.master.id).toBe(m1.id);
    });

    it('rejects no-op, back-dated and inactive-master reassignments', async () => {
      const m1 = await newMember();
      const m2 = await newMember();
      const member = await newMember({ masterMemberId: m1.id, joiningDate: '2026-03-01' });
      const same = await api().put(`/api/v1/members/${member.id}/master`).set(as('admin')).send({ masterMemberId: m1.id, effectiveFrom: '2026-04-01' }).expect(409);
      expect(same.body.error.code).toBe('no_change');
      const back = await api().put(`/api/v1/members/${member.id}/master`).set(as('admin')).send({ masterMemberId: m2.id, effectiveFrom: '2026-02-01' }).expect(422);
      expect(back.body.error.code).toBe('effective_date_before_current');
      await api().post(`/api/v1/members/${m2.id}/deactivate`).set(as('admin')).expect(200);
      const inactive = await api().put(`/api/v1/members/${member.id}/master`).set(as('admin')).send({ masterMemberId: m2.id, effectiveFrom: '2026-04-01' }).expect(422);
      expect(inactive.body.error.code).toBe('master_inactive');
    });

    it('can clear the master and one master can have many members', async () => {
      const master = await newMember();
      const a = await newMember({ masterMemberId: master.id });
      await newMember({ masterMemberId: master.id });
      const cleared = await api().put(`/api/v1/members/${a.id}/master`).set(as('admin')).send({ masterMemberId: null, effectiveFrom: '2026-05-01' }).expect(200);
      expect(cleared.body.master).toBeNull();
      const masters = (await api().get('/api/v1/masters').set(as('admin')).expect(200)).body as { master: { id: string }; members: unknown[] }[];
      expect(masters.find((x) => x.master.id === master.id)?.members).toHaveLength(1);
    });

    it('concurrent reassignments of one member leave exactly one open relationship', async () => {
      const m1 = await newMember();
      const m2 = await newMember();
      const m3 = await newMember();
      const member = await newMember({ masterMemberId: m1.id });
      await Promise.all([
        api().put(`/api/v1/members/${member.id}/master`).set(as('admin')).send({ masterMemberId: m2.id, effectiveFrom: '2026-07-01' }),
        api().put(`/api/v1/members/${member.id}/master`).set(as('admin')).send({ masterMemberId: m3.id, effectiveFrom: '2026-07-01' }),
      ]);
      const open = await ctx.prisma.memberRelationship.count({ where: { memberId: member.id, effectiveTo: null } });
      expect(open).toBe(1);
    });

    it('relationship history cannot be rewritten or deleted in the database', async () => {
      const master = await newMember();
      const m = await newMember({ masterMemberId: master.id });
      const rel = await ctx.prisma.memberRelationship.findFirstOrThrow({ where: { memberId: m.id } });
      await expect(ctx.prisma.memberRelationship.delete({ where: { id: rel.id } })).rejects.toThrow(/history/);
      await expect(ctx.prisma.memberRelationship.update({ where: { id: rel.id }, data: { effectiveFrom: new Date('2020-01-01') } })).rejects.toThrow(/history/);
    });
  });

  describe('activation rules', () => {
    it('blocks deactivating or un-flagging a master who still has active members', async () => {
      const master = await newMember();
      const m = await newMember({ masterMemberId: master.id });
      const deact = await api().post(`/api/v1/members/${master.id}/deactivate`).set(as('admin')).expect(422);
      expect(deact.body.error.code).toBe('master_has_active_members');
      const unflag = await api().put(`/api/v1/members/${master.id}`).set(as('admin')).send({ isMaster: false }).expect(422);
      expect(unflag.body.error.code).toBe('master_has_active_members');
      await api().post(`/api/v1/members/${m.id}/deactivate`).set(as('admin')).expect(200);
      await api().post(`/api/v1/members/${master.id}/deactivate`).set(as('admin')).expect(200);
      const back = await api().post(`/api/v1/members/${master.id}/activate`).set(as('admin')).expect(200);
      expect(back.body.status).toBe('ACTIVE');
    });

    it('deactivating a member disables their login and revokes their sessions', async () => {
      const m = await newMember();
      await api().post('/api/v1/users').set(as('admin')).send({ memberId: m.id, mobileNumber: m.mobileNumber, temporaryPassword: 'TempPass123', roles: ['GENERAL_MEMBER'] }).expect(201);
      const loginRes = await api().post('/api/v1/auth/login').send({ mobile: m.mobileNumber, password: 'TempPass123' }).expect(200);
      await api().post(`/api/v1/members/${m.id}/deactivate`).set(as('admin')).expect(200);
      await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${loginRes.body.accessToken}`).expect(401);
      await api().post('/api/v1/auth/refresh').send({ refreshToken: loginRes.body.refreshToken }).expect(401);
    });
  });

  describe('visibility by role', () => {
    let master: { id: string; mobileNumber: string };
    let assigned: { id: string; mobileNumber: string };
    let outsider: { id: string; mobileNumber: string };

    beforeAll(async () => {
      master = await newMember({ name: 'Visibility Master' });
      assigned = await newMember({ name: 'Visibility Assigned', masterMemberId: master.id });
      outsider = await newMember({ name: 'Visibility Outsider' });
      await createUser(ctx, { mobile: master.mobileNumber, roles: ['MASTER_MEMBER'], memberId: master.id });
      await createUser(ctx, { mobile: assigned.mobileNumber, roles: ['GENERAL_MEMBER'], memberId: assigned.id });
      tokens.master = await login(master.mobileNumber);
      tokens.assigned = await login(assigned.mobileNumber);
    });

    it('a master sees every member (reading is open, D-089)', async () => {
      const list = await api().get('/api/v1/members?pageSize=100').set(as('master')).expect(200);
      const ids = list.body.data.map((m: { id: string }) => m.id);
      expect(ids).toEqual(expect.arrayContaining([master.id, assigned.id, outsider.id]));
      await api().get(`/api/v1/members/${assigned.id}`).set(as('master')).expect(200);
      await api().get(`/api/v1/members/${outsider.id}`).set(as('master')).expect(200);
    });

    it('a general member sees every member too; unknown members are still 404', async () => {
      const list = await api().get('/api/v1/members?pageSize=100').set(as('assigned')).expect(200);
      expect(list.body.data.map((m: { id: string }) => m.id)).toEqual(expect.arrayContaining([assigned.id, master.id, outsider.id]));
      await api().get(`/api/v1/members/${master.id}`).set(as('assigned')).expect(200);
      await api().get('/api/v1/members/00000000-0000-4000-8000-000000000000').set(as('assigned')).expect(404);
    });

    it('only admins can write; everyone can list masters', async () => {
      const body = { name: 'Nope Person', mobileNumber: mobile(), joiningDate: '2026-01-01' };
      await api().post('/api/v1/members').set(as('master')).send(body).expect(403);
      await api().post('/api/v1/members').set(as('assigned')).send(body).expect(403);
      await api().put(`/api/v1/members/${assigned.id}`).set(as('master')).send({ name: 'Hacked' }).expect(403);
      await api().put(`/api/v1/members/${assigned.id}/master`).set(as('master')).send({ masterMemberId: null, effectiveFrom: '2026-06-01' }).expect(403);
      await api().post(`/api/v1/members/${assigned.id}/deactivate`).set(as('master')).expect(403);
      await api().get('/api/v1/masters').set(as('assigned')).expect(200);
      const masters = (await api().get('/api/v1/masters').set(as('master')).expect(200)).body;
      expect(masters.some((m: { master: { id: string } }) => m.master.id === master.id)).toBe(true);
      await api().get('/api/v1/users').set(as('master')).expect(403);
    });
  });

  describe('user management', () => {
    it('creates a login that must change its password, and enforces the rules', async () => {
      const m = await newMember();
      const created = await api().post('/api/v1/users').set(as('admin')).send({ memberId: m.id, mobileNumber: m.mobileNumber, temporaryPassword: 'TempPass123', roles: ['MASTER_MEMBER'], canRecordPayments: true }).expect(201);
      expect(created.body).toMatchObject({ roles: ['MASTER_MEMBER'], mustChangePassword: true, canRecordPayments: true });
      expect(created.body).not.toHaveProperty('passwordHash');
      const tok = await login(m.mobileNumber, 'TempPass123');
      const me = await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${tok}`).expect(200);
      expect(me.body.mustChangePassword).toBe(true);
      expect(me.body.memberId).toBe(m.id);

      const dup = await api().post('/api/v1/users').set(as('admin')).send({ memberId: m.id, mobileNumber: m.mobileNumber, temporaryPassword: 'TempPass123', roles: ['GENERAL_MEMBER'] }).expect(409);
      expect(dup.body.error.code).toBe('login_exists');
      const other = await newMember();
      const mismatch = await api().post('/api/v1/users').set(as('admin')).send({ memberId: other.id, mobileNumber: mobile(), temporaryPassword: 'TempPass123', roles: ['GENERAL_MEMBER'] }).expect(422);
      expect(mismatch.body.error.code).toBe('mobile_mismatch');
      const noMember = await api().post('/api/v1/users').set(as('admin')).send({ mobileNumber: mobile(), temporaryPassword: 'TempPass123', roles: ['GENERAL_MEMBER'] }).expect(422);
      expect(noMember.body.error.code).toBe('member_required');
    });

    it('updates roles, resets passwords and protects the last admin', async () => {
      const m = await newMember();
      const u = (await api().post('/api/v1/users').set(as('admin')).send({ memberId: m.id, mobileNumber: m.mobileNumber, temporaryPassword: 'TempPass123', roles: ['GENERAL_MEMBER'] }).expect(201)).body;
      const upd = await api().put(`/api/v1/users/${u.id}`).set(as('admin')).send({ roles: ['MASTER_MEMBER'], canRecordPayments: true }).expect(200);
      expect(upd.body).toMatchObject({ roles: ['MASTER_MEMBER'], canRecordPayments: true });

      const first = await api().post('/api/v1/auth/login').send({ mobile: m.mobileNumber, password: 'TempPass123' }).expect(200);
      await api().post(`/api/v1/users/${u.id}/reset-password`).set(as('admin')).send({ temporaryPassword: 'ResetPass456' }).expect(204);
      await api().post('/api/v1/auth/refresh').send({ refreshToken: first.body.refreshToken }).expect(401);
      await api().post('/api/v1/auth/login').send({ mobile: m.mobileNumber, password: 'TempPass123' }).expect(401);
      await api().post('/api/v1/auth/login').send({ mobile: m.mobileNumber, password: 'ResetPass456' }).expect(200);

      const users = (await api().get('/api/v1/users').set(as('admin')).expect(200)).body as { id: string; mobileNumber: string }[];
      const admin = users.find((x) => x.mobileNumber === '9300000001')!;
      const last = await api().put(`/api/v1/users/${admin.id}`).set(as('admin')).send({ status: 'INACTIVE' }).expect(422);
      expect(last.body.error.code).toBe('last_admin');
      const demote = await api().put(`/api/v1/users/${admin.id}`).set(as('admin')).send({ roles: ['MASTER_MEMBER'] }).expect(422);
      expect(['last_admin', 'member_required']).toContain(demote.body.error.code);
    });
  });
});
