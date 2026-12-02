import { z } from 'zod';
import { mobileSchema, paginationQuerySchema, ROLE_CODES } from './common';

export const MEMBER_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

/** YYYY-MM-DD calendar date (society timezone, no time part). */
export const dateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), 'Invalid date');

const nameSchema = z.string().trim().min(2, 'Name is too short').max(100);

export const createMemberSchema = z.object({
  name: nameSchema,
  mobileNumber: mobileSchema,
  joiningDate: dateOnlySchema,
  /** Optional; generated (M0001, M0002, ...) when omitted. */
  memberCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{2,20}$/, 'Use 2-20 letters, digits or dashes')
    .optional(),
  masterMemberId: z.string().uuid().nullable().optional(),
  /** Mark the member as a master (can be responsible for others' loans). Set automatically when assigned as master. */
  isMaster: z.boolean().optional(),
});
export type CreateMemberInput = z.infer<typeof createMemberSchema>;

export const updateMemberSchema = z
  .object({
    name: nameSchema,
    mobileNumber: mobileSchema,
    joiningDate: dateOnlySchema,
    isMaster: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

export const assignMasterSchema = z.object({
  masterMemberId: z.string().uuid().nullable(),
  effectiveFrom: dateOnlySchema,
});
export type AssignMasterInput = z.infer<typeof assignMasterSchema>;

export const memberListQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(100).optional(),
  status: z.enum(MEMBER_STATUSES).optional(),
  masterId: z.string().uuid().optional(),
  isMaster: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type MemberListQuery = z.infer<typeof memberListQuerySchema>;

export interface MemberDto {
  id: string;
  memberCode: string;
  name: string;
  mobileNumber: string;
  joiningDate: string;
  status: MemberStatus;
  isMaster: boolean;
  master: { id: string; name: string; memberCode: string } | null;
  hasLogin: boolean;
}

export interface MemberRelationshipDto {
  id: string;
  master: { id: string; name: string; memberCode: string };
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface MemberDetailDto extends MemberDto {
  relationships: MemberRelationshipDto[];
}

export interface MasterWithMembersDto {
  master: MemberDto;
  members: MemberDto[];
}

// ---- Users (logins) ----

export const createUserSchema = z.object({
  memberId: z.string().uuid().nullable().optional(),
  mobileNumber: mobileSchema,
  /** Temporary password; the user must change it at first login. */
  temporaryPassword: z.string().min(8).max(72),
  roles: z.array(z.enum(ROLE_CODES)).min(1),
  canRecordPayments: z.boolean().optional(),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

export const updateUserSchema = z
  .object({
    roles: z.array(z.enum(ROLE_CODES)).min(1),
    canRecordPayments: z.boolean(),
    status: z.enum(MEMBER_STATUSES),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const resetPasswordSchema = z.object({ temporaryPassword: z.string().min(8).max(72) });
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export interface UserDto {
  id: string;
  mobileNumber: string;
  status: MemberStatus;
  roles: (typeof ROLE_CODES)[number][];
  canRecordPayments: boolean;
  mustChangePassword: boolean;
  member: { id: string; name: string; memberCode: string } | null;
  lastLoginAt: string | null;
}
