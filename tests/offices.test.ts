import { beforeAll, describe, expect, it } from 'vitest';
import { adminAtBranch, CREATED, FORBIDDEN, OK, type Client, type Json } from './helpers.js';

const UNKNOWN_OFFICE = 999_999;

let api: Client;
let officeId: number;

/** The body the "Samity Create" screen sends: it has no office field, and blank fields are null. */
const samityForm = (name: string): Json => ({
  centerType: 'samity', samityType: 'female', name, collectionType: 'R', locationId: null, employeeId: null, collectionDay: 0,
  collectionDate: null, openingDate: null, centerTime: null, countryId: null, divisionId: null, districtId: null, upazilaId: null,
  unionId: null, villageId: null, zipCode: null, address: null,
});

beforeAll(async () => {
  ({ api, officeId } = await adminAtBranch());
});

describe('office of a new record', () => {
  it('creates and edits a samity in the session office when the form sends no office', async () => {
    const created = await api.post('/centers', samityForm('Office From Session'));
    expect(created.body.error).toBeUndefined();
    expect(created.status).toBe(CREATED);
    expect(Number(created.body.data?.officeId)).toBe(officeId);

    const edited = await api.put(`/centers/${Number(created.body.data?.id)}`, { ...samityForm('Renamed'), status: 'active' });
    expect(edited.status).toBe(OK);
    expect(String(edited.body.data?.name)).toBe('Renamed');
    expect(Number(edited.body.data?.officeId)).toBe(officeId);
  });

  it('treats a blank office as the session office', async () => {
    for (const blank of [null, '']) {
      const reply = await api.post('/centers', { ...samityForm('Blank Office'), officeId: blank });
      expect(reply.status).toBe(CREATED);
      expect(Number(reply.body.data?.officeId)).toBe(officeId);
    }
  });

  it('still refuses an office outside the working area', async () => {
    expect((await api.post('/centers', { ...samityForm('Elsewhere'), officeId: UNKNOWN_OFFICE })).status).not.toBe(CREATED);
    expect((await api.post('/working-area-logs', { workingArea: 'X', officeId: UNKNOWN_OFFICE })).status).toBe(FORBIDDEN);
  });
});
