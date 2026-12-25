/**
 * Two notices of Personnel for whoever runs it — an administrator or HR: somebody asks for a certificate, and a trial, a
 * contract or a document is about to end. Client-safe: the bell imports these, the stores write them. The words are in
 * src/lib/notifications/crm-notice-text.ts, the types in ENTITY_TO_MODULE (taxonomy.ts).
 */
export const PERSONNEL_CERTIFICATE_NOTIFICATION_ENTITY = "mtm_attendance_certificate"
export const PERSONNEL_CERTIFICATE_NOTIFICATION_KIND = "mtm.attendanceCertificate.asked"
export const PERSONNEL_CERTIFICATE_NOTIFICATION_URL = "/mtm/attendance/documents"
export const PERSONNEL_DEADLINE_NOTIFICATION_ENTITY = "mtm_attendance_deadline"
export const PERSONNEL_DEADLINE_NOTIFICATION_KIND = "mtm.attendanceDeadline.near"
export const PERSONNEL_DEADLINE_NOTIFICATION_URL = "/mtm/attendance/people"
