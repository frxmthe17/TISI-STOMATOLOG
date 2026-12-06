import { authHandlers } from './auth'
import { patientHandlers } from './patients'
import { appointmentHandlers } from './appointments'
import { referenceHandlers } from './reference'
import { dentalHandlers } from './dental'
import { recordHandlers } from './records'
import { fileHandlers } from './files'

export const handlers = [...authHandlers, ...patientHandlers, ...appointmentHandlers, ...referenceHandlers, ...dentalHandlers, ...recordHandlers, ...fileHandlers]
