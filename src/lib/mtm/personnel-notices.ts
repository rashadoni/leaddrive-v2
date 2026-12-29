/**
 * Notices of Personnel for whoever runs it — an administrator or HR: somebody asks for a certificate, and a trial, a
 * contract or a document is about to end, somebody answered the questions about their file; and for whoever leads a vacancy (hiring-store.ts). Client-safe: the bell imports these, the stores write them. The words are in
 * src/lib/notifications/crm-notice-text.ts, the types in ENTITY_TO_MODULE (taxonomy.ts).
 */
export const PERSONNEL_CERTIFICATE_NOTIFICATION_ENTITY = "mtm_attendance_certificate"
export const PERSONNEL_CERTIFICATE_NOTIFICATION_KIND = "mtm.attendanceCertificate.asked"
export const PERSONNEL_CERTIFICATE_NOTIFICATION_URL = "/mtm/attendance/documents"
export const PERSONNEL_DEADLINE_NOTIFICATION_ENTITY = "mtm_attendance_deadline"
export const PERSONNEL_DEADLINE_NOTIFICATION_KIND = "mtm.attendanceDeadline.near"
export const PERSONNEL_DEADLINE_NOTIFICATION_URL = "/mtm/attendance/people"
/** A candidate applied, is met in an hour, is to be called again, or said yes: the notice opens them. */
export const PERSONNEL_HIRING_NOTIFICATION_ENTITY = "mtm_attendance_hiring"
export const PERSONNEL_HIRING_NOTIFICATION_KIND = "mtm.attendanceHiring.candidate"
export const PERSONNEL_HIRING_NOTIFICATION_URL = "/mtm/attendance/hiring"
export const personnelHiringNotificationUrl = (candidateId: string | null | undefined) => (candidateId ? `${PERSONNEL_HIRING_NOTIFICATION_URL}?candidate=${encodeURIComponent(candidateId)}` : PERSONNEL_HIRING_NOTIFICATION_URL)
/** Somebody answered what HR asked for their personal file, or reports a change (file-requests-store.ts): the notice opens the answers. */
export const PERSONNEL_FILE_NOTIFICATION_ENTITY = "mtm_attendance_file_request"
export const PERSONNEL_FILE_NOTIFICATION_KIND = "mtm.attendanceFile.answered"
export const personnelFileNotificationUrl = (requestId: string | null | undefined) => `/mtm/attendance/people?tab=files${requestId ? `&request=${encodeURIComponent(requestId)}` : ""}`
