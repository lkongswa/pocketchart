import { contextBridge, ipcRenderer, webUtils } from 'electron';

const api = {
  // App Info
  app: {
    getVersion: () => ipcRenderer.invoke('app:getVersion'),
  },

  // Help / Report a problem — technical context only, scrubbed in main
  help: {
    getDiagnostics: () => ipcRenderer.invoke('help:getDiagnostics'),
    recordPageError: (message: string) => ipcRenderer.invoke('help:recordPageError', message),
    openReportEmail: (data: { subject: string; body: string }) => ipcRenderer.invoke('help:openReportEmail', data),
  },

  // Encryption (available before DB is open)
  encryption: {
    getStatus: () => ipcRenderer.invoke('encryption:getStatus') as Promise<{ needsSetup: boolean; needsPassphrase: boolean; needsMigration: boolean; decryptionNeeded?: boolean }>,
    setup: (passphrase: string) => ipcRenderer.invoke('encryption:setup', passphrase) as Promise<{ success: boolean; recoveryKey?: string }>,
    setupPlaintext: () => ipcRenderer.invoke('encryption:setupPlaintext') as Promise<{ success: boolean }>,
    unlock: (passphrase: string) => ipcRenderer.invoke('encryption:unlock', passphrase) as Promise<{ success: boolean; error?: string }>,
    unlockWithRecovery: (recoveryKey: string) => ipcRenderer.invoke('encryption:unlockWithRecovery', recoveryKey) as Promise<{ success: boolean; error?: string }>,
    changePassphrase: (current: string, newPass: string) => ipcRenderer.invoke('encryption:changePassphrase', current, newPass) as Promise<{ success: boolean; error?: string }>,
    regenerateRecoveryKey: (passphrase: string) => ipcRenderer.invoke('encryption:regenerateRecoveryKey', passphrase) as Promise<{ success: boolean; recoveryKey?: string; error?: string }>,
    verifyPassphrase: (passphrase: string) => ipcRenderer.invoke('encryption:verifyPassphrase', passphrase) as Promise<boolean>,
    migrateAndSetup: (passphrase: string) => ipcRenderer.invoke('encryption:migrateAndSetup', passphrase) as Promise<{ success: boolean; recoveryKey?: string; error?: string }>,
    onDbReady: (callback: () => void) => {
      ipcRenderer.on('db:ready', callback);
      return () => ipcRenderer.removeListener('db:ready', callback);
    },
  },

  // Restore (available before DB is open — used by RestoreScreen)
  restore: {
    pickFile: () => ipcRenderer.invoke('restore:pickFile') as Promise<string | null>,
    needsPassphrase: (filePath: string) => ipcRenderer.invoke('restore:needsPassphrase', filePath) as Promise<boolean>,
    validateAndSummarize: (filePath: string, passphrase: string) =>
      ipcRenderer.invoke('restore:validateAndSummarize', filePath, passphrase) as Promise<{ summary?: any; error?: string }>,
    execute: (filePath: string, passphrase: string) =>
      ipcRenderer.invoke('restore:execute', filePath, passphrase) as Promise<{ success: boolean; recoveryKey?: string; error?: string }>,
    executeFromSettings: (filePath: string, passphrase: string) =>
      ipcRenderer.invoke('restore:executeFromSettings', filePath, passphrase) as Promise<{ success: boolean; error?: string }>,
    getBackupClients: (filePath: string, passphrase: string) =>
      ipcRenderer.invoke('restore:getBackupClients', filePath, passphrase) as Promise<{ clients?: any[]; error?: string }>,
    importClients: (filePath: string, passphrase: string, clientIds: number[]) =>
      ipcRenderer.invoke('restore:importClients', filePath, passphrase, clientIds) as Promise<any>,
    getCurrentSummary: () =>
      ipcRenderer.invoke('restore:getCurrentSummary') as Promise<any>,
    getPendingRecoveryKey: () =>
      ipcRenderer.invoke('restore:getPendingRecoveryKey') as Promise<string | null>,
    clearPendingRecoveryKey: () =>
      ipcRenderer.invoke('restore:clearPendingRecoveryKey') as Promise<void>,
  },

  // Practice
  practice: {
    get: () => ipcRenderer.invoke('practice:get'),
    save: (data: any) => ipcRenderer.invoke('practice:save', data),
  },

  // Clients
  clients: {
    list: (filters?: any) => ipcRenderer.invoke('clients:list', filters),
    get: (id: number) => ipcRenderer.invoke('clients:get', id),
    create: (data: any) => ipcRenderer.invoke('clients:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('clients:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('clients:delete', id),
    canRemove: (id: number) => ipcRenderer.invoke('clients:canRemove', id),
    remove: (id: number) => ipcRenderer.invoke('clients:remove', id),
  },

  // Goals
  goals: {
    listByClient: (clientId: number) => ipcRenderer.invoke('goals:listByClient', clientId),
    create: (data: any) => ipcRenderer.invoke('goals:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('goals:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('goals:delete', id),
    tagSource: (goalId: number, docId: number, docType: string) => ipcRenderer.invoke('goals:tagSource', goalId, docId, docType),
    getProgressHistory: (goalId: number) => ipcRenderer.invoke('goals:getProgressHistory', goalId),
    getProgressHistoryBatch: (goalIds: number[]) => ipcRenderer.invoke('goals:getProgressHistoryBatch', goalIds),
    addProgressEntry: (data: any) => ipcRenderer.invoke('goals:addProgressEntry', data),
  },
  progressTasks: {
    listByClient: (clientId: number) => ipcRenderer.invoke('progressTasks:listByClient', clientId),
    create: (data: { client_id: number; name: string }) => ipcRenderer.invoke('progressTasks:create', data),
    rename: (id: number, name: string) => ipcRenderer.invoke('progressTasks:rename', id, name),
    delete: (id: number) => ipcRenderer.invoke('progressTasks:delete', id),
    saveEntry: (data: { task_id: number; recorded_date: string; level?: string; accuracy?: number | null; note?: string }) => ipcRenderer.invoke('progressTasks:saveEntry', data),
  },

  // Staged Goals
  stagedGoals: {
    listByClient: (clientId: number) => ipcRenderer.invoke('stagedGoals:listByClient', clientId),
    listAllByClient: (clientId: number) => ipcRenderer.invoke('stagedGoals:listAllByClient', clientId),
    create: (data: any) => ipcRenderer.invoke('stagedGoals:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('stagedGoals:update', id, data),
    promote: (id: number, noteId: number) => ipcRenderer.invoke('stagedGoals:promote', id, noteId),
    dismiss: (id: number, reason: string) => ipcRenderer.invoke('stagedGoals:dismiss', id, reason),
  },

  // Progress Report Goals
  progressReportGoals: {
    listByNote: (noteId: number) => ipcRenderer.invoke('progressReportGoals:listByNote', noteId),
    upsert: (noteId: number, goals: any[]) => ipcRenderer.invoke('progressReportGoals:upsert', noteId, goals),
    getLastForGoal: (goalId: number) => ipcRenderer.invoke('progressReportGoals:getLastForGoal', goalId),
  },

  // Notes
  notes: {
    setPayer: (noteId: number, data: any) => ipcRenderer.invoke('notes:setPayer', noteId, data),
    list: (filters?: any) => ipcRenderer.invoke('notes:list', filters),
    listByClient: (clientId: number) => ipcRenderer.invoke('notes:listByClient', clientId),
    listAll: () => ipcRenderer.invoke('notes:listAll'),
    get: (id: number) => ipcRenderer.invoke('notes:get', id),
    create: (data: any) => ipcRenderer.invoke('notes:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('notes:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('notes:delete', id),
    getEpisodeSummary: (clientId: number) => ipcRenderer.invoke('notes:getEpisodeSummary', clientId),
    getUnbilledForClient: (clientId: number) => ipcRenderer.invoke('notes:getUnbilledForClient', clientId),
    getBilledIdsForClient: (clientId: number) => ipcRenderer.invoke('notes:getBilledIdsForClient', clientId),
    generatePdf: (noteId: number) => ipcRenderer.invoke('notes:generatePdf', noteId),
    generateBulkPdf: (noteIds: number[]) => ipcRenderer.invoke('notes:generateBulkPdf', noteIds),
    savePdf: (data: { base64Pdf: string; filename: string }) => ipcRenderer.invoke('notes:savePdf', data),
    listAmendments: (noteId: number) => ipcRenderer.invoke('notes:listAmendments', noteId),
    amend: (noteId: number, data: any, reason: string) => ipcRenderer.invoke('notes:amend', noteId, data, reason),
    generateVersionPdf: (noteId: number, amendmentId: number) => ipcRenderer.invoke('notes:generateVersionPdf', noteId, amendmentId),
  },

  // Evaluations
  evaluations: {
    listByClient: (clientId: number) => ipcRenderer.invoke('evaluations:listByClient', clientId),
    get: (id: number) => ipcRenderer.invoke('evaluations:get', id),
    create: (data: any) => ipcRenderer.invoke('evaluations:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('evaluations:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('evaluations:delete', id),
    createReassessment: (clientId: number) => ipcRenderer.invoke('evaluations:createReassessment', clientId),
    correctDate: (id: number, newDate: string, reason: string) => ipcRenderer.invoke('evaluations:correctDate', id, newDate, reason),
    amend: (id: number, data: any, reason: string) => ipcRenderer.invoke('evaluations:amend', id, data, reason),
    countIncomplete: () => ipcRenderer.invoke('evaluations:countIncomplete'),
    listIncomplete: () => ipcRenderer.invoke('evaluations:listIncomplete'),
    listAll: () => ipcRenderer.invoke('evaluations:listAll'),
    generatePdf: (evalId: number) => ipcRenderer.invoke('evaluations:generatePdf', evalId),
    generateVersionPdf: (evalId: number, versionIndex: number) => ipcRenderer.invoke('evaluations:generateVersionPdf', evalId, versionIndex),
    signatureLog: (evalId: number) => ipcRenderer.invoke('evaluations:signatureLog', evalId),
    addSignatureFollowup: (data: any) => ipcRenderer.invoke('evaluations:addSignatureFollowup', data),
    signatureLogPdf: (evalId: number) => ipcRenderer.invoke('evaluations:signatureLogPdf', evalId),
  },

  // Appointments
  appointments: {
    list: (filters?: any) => ipcRenderer.invoke('appointments:list', filters),
    create: (data: any) => ipcRenderer.invoke('appointments:create', data),
    createBatch: (items: any[]) => ipcRenderer.invoke('appointments:createBatch', items),
    update: (id: number, data: any) => ipcRenderer.invoke('appointments:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('appointments:delete', id),
    linkEval: (appointmentId: number, evaluationId: number) => ipcRenderer.invoke('appointments:linkEval', appointmentId, evaluationId),
    linkNote: (appointmentId: number, noteId: number) => ipcRenderer.invoke('appointments:linkNote', appointmentId, noteId),
    locationHints: (who?: any) => ipcRenderer.invoke('appointments:locationHints', who),
    lastAbn: (clientId: number) => ipcRenderer.invoke('appointments:lastAbn', clientId),
  },

  // Note Bank
  noteBank: {
    list: (filters?: any) => ipcRenderer.invoke('noteBank:list', filters),
    create: (data: any) => ipcRenderer.invoke('noteBank:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('noteBank:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('noteBank:delete', id),
    toggleFavorite: (id: number) => ipcRenderer.invoke('noteBank:toggleFavorite', id),
    getCategories: (discipline: string) => ipcRenderer.invoke('noteBank:getCategories', discipline),
  },

  // Pattern Overrides
  patternOverrides: {
    list: () => ipcRenderer.invoke('patternOverrides:list'),
    upsert: (patternId: string, componentKey: string, customOptions: string[], removedOptions: string[]) =>
      ipcRenderer.invoke('patternOverrides:upsert', patternId, componentKey, customOptions, removedOptions),
    delete: (patternId: string, componentKey: string) =>
      ipcRenderer.invoke('patternOverrides:delete', patternId, componentKey),
    deleteAll: (patternId: string) =>
      ipcRenderer.invoke('patternOverrides:deleteAll', patternId),
  },

  // Custom Patterns
  customPatterns: {
    list: () => ipcRenderer.invoke('customPatterns:list'),
    create: (data: any) => ipcRenderer.invoke('customPatterns:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('customPatterns:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('customPatterns:delete', id),
  },

  // Settings
  settings: {
    get: (key: string) => ipcRenderer.invoke('settings:get', key),
    set: (key: string, value: string) => ipcRenderer.invoke('settings:set', key, value),
  },

  // Superbill
  superbill: {
    generate: (data: any) => ipcRenderer.invoke('superbill:generate', data),
    save: (data: any) => ipcRenderer.invoke('superbill:save', data),
    generateBulk: (data: any) => ipcRenderer.invoke('superbill:generateBulk', data),
  },

  // Client account statement (charges + payments + balance for a date range)
  statement: {
    generate: (data: { clientId: number; startDate: string; endDate: string }) => ipcRenderer.invoke('statement:generate', data),
    save: (data: { base64Pdf: string; filename: string }) => ipcRenderer.invoke('statement:save', data),
  },

  // CMS-1500 Claim Form
  cms1500: {
    generate: (data: { clientId: number; noteIds: number[]; printMode?: 'full' | 'data-only' }) => ipcRenderer.invoke('cms1500:generate', data),
    save: (data: { base64Pdf: string; filename: string }) => ipcRenderer.invoke('cms1500:save', data),
    openPreview: (data: { base64Pdf: string; filename: string }) => ipcRenderer.invoke('cms1500:openPreview', data),
    getUnbilledClients: () => ipcRenderer.invoke('cms1500:getUnbilledClients'),
    generateBulk: (data: any) => ipcRenderer.invoke('cms1500:generateBulk', data),
    markBilled: (noteIds: number[]) => ipcRenderer.invoke('cms1500:markBilled', noteIds),
    clearBilled: (noteIds: number[]) => ipcRenderer.invoke('cms1500:clearBilled', noteIds),
    saveBulk: (data: { pdfs: Array<{ base64Pdf: string; filename: string }> }) => ipcRenderer.invoke('cms1500:saveBulk', data),
    generateAlignmentTest: () => ipcRenderer.invoke('cms1500:generateAlignmentTest'),
  },

  // Backup & Export
  backup: {
    exportManual: () => ipcRenderer.invoke('backup:exportManual'),
    getDbPath: () => ipcRenderer.invoke('backup:getDbPath'),
    exportClientPdf: (data: { clientId: number }) => ipcRenderer.invoke('backup:exportClientPdf', data),
    savePdf: (data: { base64Pdf: string; defaultFilename: string }) => ipcRenderer.invoke('backup:savePdf', data),
    exportCsv: () => ipcRenderer.invoke('backup:exportCsv'),
    exportAllChartsPdf: () => ipcRenderer.invoke('backup:exportAllChartsPdf'),
    pickBackupFolder: () => ipcRenderer.invoke('backup:pickBackupFolder'),
    clearBackupFolder: () => ipcRenderer.invoke('backup:clearBackupFolder'),
    quickBackup: () => ipcRenderer.invoke('backup:quickBackup'),
  },

  // Storage Location
  storage: {
    getDataPath: () => ipcRenderer.invoke('storage:getDataPath'),
    setDataPath: () => ipcRenderer.invoke('storage:setDataPath'),
    getDefaultPath: () => ipcRenderer.invoke('storage:getDefaultPath'),
    resetDataPath: () => ipcRenderer.invoke('storage:resetDataPath'),
    detectCloud: (folderPath: string) => ipcRenderer.invoke('storage:detectCloud', folderPath),
  },

  // Practice Logo
  logo: {
    upload: () => ipcRenderer.invoke('logo:upload'),
    get: () => ipcRenderer.invoke('logo:get'),
    getBase64: () => ipcRenderer.invoke('logo:getBase64'),
    remove: () => ipcRenderer.invoke('logo:remove'),
  },

  // Security
  security: {
    isPinEnabled: () => ipcRenderer.invoke('security:isPinEnabled'),
    setPin: (newPin: string, currentPin?: string) => ipcRenderer.invoke('security:setPin', newPin, currentPin),
    verifyPin: (pin: string) => ipcRenderer.invoke('security:verifyPin', pin),
    removePin: (currentPin: string) => ipcRenderer.invoke('security:removePin', currentPin),
    requestPinReset: () => ipcRenderer.invoke('security:requestPinReset'),
    verifyRecoveryToken: (token: string) => ipcRenderer.invoke('security:verifyRecoveryToken', token),
    getTimeoutMinutes: () => ipcRenderer.invoke('security:getTimeoutMinutes'),
    setTimeoutMinutes: (minutes: number) => ipcRenderer.invoke('security:setTimeoutMinutes', minutes),
  },

  // Client Documents
  documents: {
    upload: (data: {
      clientId: number;
      category?: string;
      certification_period_start?: string;
      certification_period_end?: string;
      received_date?: string;
      sent_date?: string;
      physician_name?: string;
    }) => ipcRenderer.invoke('documents:upload', data),
    uploadFromPath: (data: {
      clientId: number;
      filePath: string;
      category?: string;
    }) => ipcRenderer.invoke('documents:uploadFromPath', data),
    /** A file dropped on a chart: filed under the kind PocketChart can tell it is. */
    dropIn: (data: { clientId: number; filePath: string; text?: string }) => ipcRenderer.invoke('documents:dropIn', data),
    /** Where a dropped file is on this computer ('' if it isn't on it). Electron no longer puts it on File.path. */
    pathForFile: (file: Parameters<typeof webUtils.getPathForFile>[0]) => webUtils.getPathForFile(file),
    updateMeta: (data: {
      documentId: number;
      certification_period_start?: string;
      certification_period_end?: string;
      received_date?: string;
      sent_date?: string;
      physician_name?: string;
      category?: string;
    }) => ipcRenderer.invoke('documents:updateMeta', data),
    list: (data: { clientId: number }) => ipcRenderer.invoke('documents:list', data),
    open: (data: { documentId: number }) => ipcRenderer.invoke('documents:open', data),
    delete: (data: { documentId: number }) => ipcRenderer.invoke('documents:delete', data),
    getPath: (data: { documentId: number }) => ipcRenderer.invoke('documents:getPath', data),
  },
  // Feedback
  // Review Prompts
  reviewPrompts: {
    checkEligible: () => ipcRenderer.invoke('review-prompts:check-eligible') as Promise<{ eligible: boolean; milestone: string | null }>,
    record: (data: { rating: number | null; action: string }) => ipcRenderer.invoke('review-prompts:record', data) as Promise<{ id: number }>,
  },
  // License
  license: {
    getStatus: () => ipcRenderer.invoke('license:getStatus'),
    activate: (licenseKey: string) => ipcRenderer.invoke('license:activate', licenseKey),
    deactivate: () => ipcRenderer.invoke('license:deactivate'),
    getActivationInfo: () => ipcRenderer.invoke('license:getActivationInfo'),
    onTierChanged: (callback: (tier: string) => void) => {
      const handler = (_event: unknown, tier: string) => callback(tier);
      ipcRenderer.on('license:tierChanged', handler);
      return () => { ipcRenderer.removeListener('license:tierChanged', handler); };
    },
  },

  // Secure Storage (OS-level encryption for API keys, etc.)
  secureStorage: {
    isAvailable: () => ipcRenderer.invoke('secureStorage:isAvailable'),
    set: (key: string, value: string) => ipcRenderer.invoke('secureStorage:set', key, value),
    get: (key: string) => ipcRenderer.invoke('secureStorage:get', key),
    getMasked: (key: string) => ipcRenderer.invoke('secureStorage:getMasked', key),
    delete: (key: string) => ipcRenderer.invoke('secureStorage:delete', key),
    exists: (key: string) => ipcRenderer.invoke('secureStorage:exists', key),
  },

  // System events (power, sleep, etc.)
  system: {
    onLock: (callback: () => void) => {
      const handler = () => callback();
      ipcRenderer.on('system:lock', handler);
      return () => { ipcRenderer.removeListener('system:lock', handler); };
    },
  },

  // V2 Billing - Fee Schedule
  feeSchedule: {
    list: () => ipcRenderer.invoke('feeSchedule:list'),
    get: (id: number) => ipcRenderer.invoke('feeSchedule:get', id),
    create: (data: any) => ipcRenderer.invoke('feeSchedule:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('feeSchedule:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('feeSchedule:delete', id),
    reset: (discipline: string) => ipcRenderer.invoke('feeSchedule:reset', discipline),
  },

  // V2 Billing - Invoices
  invoices: {
    list: (filters?: any) => ipcRenderer.invoke('invoices:list', filters),
    get: (id: number) => ipcRenderer.invoke('invoices:get', id),
    create: (data: any, items: any[]) => ipcRenderer.invoke('invoices:create', data, items),
    update: (id: number, data: any) => ipcRenderer.invoke('invoices:update', id, data),
    replaceItems: (invoiceId: number, items: any[]) => ipcRenderer.invoke('invoices:replaceItems', invoiceId, items),
    delete: (id: number) => ipcRenderer.invoke('invoices:delete', id),
    uninvoice: (id: number) => ipcRenderer.invoke('invoices:uninvoice', id),
    generateFromNotes: (clientId: number, noteIds: number[], entityId?: number) => ipcRenderer.invoke('invoices:generateFromNotes', clientId, noteIds, entityId),
    generatePdf: (invoiceId: number) => ipcRenderer.invoke('invoices:generatePdf', invoiceId),
    savePdf: (data: { base64Pdf: string; filename: string }) => ipcRenderer.invoke('invoices:savePdf', data),
    noteStatuses: () => ipcRenderer.invoke('invoices:noteStatuses'),
    createFeeInvoice: (data: { client_id?: number; entity_id?: number; description: string; amount: number; service_date: string }) => ipcRenderer.invoke('invoices:createFeeInvoice', data),
    prepareEmail: (invoiceId: number) => ipcRenderer.invoke('invoices:prepareEmail', invoiceId),
    email: (data: { invoiceId: number; to: string; cc?: string; subject: string; bodyText: string }) => ipcRenderer.invoke('invoices:email', data),
  },

  // ── Invoice Email template (Pro) ──
  invoiceEmail: {
    getConfig: () => ipcRenderer.invoke('invoiceEmail:getConfig'),
    saveConfig: (cfg: { subject?: string; body?: string }) => ipcRenderer.invoke('invoiceEmail:saveConfig', cfg),
  },

  // Revenue Pipeline
  billing: {
    getOverview: () => ipcRenderer.invoke('billing:getOverview'),
    setCollectBy: (invoiceId: number, by: 'cash' | null) => ipcRenderer.invoke('billing:setCollectBy', invoiceId, by),
    invoicePatientShare: (claimId: number) => ipcRenderer.invoke('billing:invoicePatientShare', claimId),
    getPipelineData: (options?: { paidDays?: number }) =>
      ipcRenderer.invoke('billing:getPipelineData', options),
    quickInvoice: (data: { clientId: number; noteIds: number[]; entityId?: number }) =>
      ipcRenderer.invoke('billing:quickInvoice', data),
    quickInvoiceFromAppointment: (data: { appointmentId: number; clientId: number; entityId?: number; cptCode?: string }) =>
      ipcRenderer.invoke('billing:quickInvoiceFromAppointment', data),
    unbilledSessions: (clientId: number) =>
      ipcRenderer.invoke('billing:unbilledSessions', clientId),
  },

  // V2 Billing - Payments
  payments: {
    list: (filters?: any) => ipcRenderer.invoke('payments:list', filters),
    create: (data: any) => ipcRenderer.invoke('payments:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('payments:update', id, data),
    refund: (id: number) => ipcRenderer.invoke('payments:refund', id),
    delete: (id: number) => ipcRenderer.invoke('payments:delete', id),
    suggestMatches: (clientId: number) => ipcRenderer.invoke('payments:suggestMatches', clientId),
    applyMatches: (clientId: number, data: { assignments: Array<{ paymentId: number; invoiceId: number | null }>; removePaymentIds: number[] }) =>
      ipcRenderer.invoke('payments:applyMatches', clientId, data),
    planOldestFirst: (clientId: number) => ipcRenderer.invoke('payments:planOldestFirst', clientId),
    listRemoved: (clientId: number) => ipcRenderer.invoke('payments:listRemoved', clientId),
    restore: (id: number) => ipcRenderer.invoke('payments:restore', id),
    applyOldestFirst: (clientId: number) => ipcRenderer.invoke('payments:applyOldestFirst', clientId),
  },

  // CSV Payment Import
  csvImport: {
    pickFile: () => ipcRenderer.invoke('csvImport:pickFile') as Promise<string | null>,
    parseFile: (filePath: string) => ipcRenderer.invoke('csvImport:parseFile', filePath),
    autoDetectColumns: (headers: string[], sampleRows?: Record<string, string>[]) => ipcRenderer.invoke('csvImport:autoDetectColumns', headers, sampleRows),
    matchClients: (data: any) => ipcRenderer.invoke('csvImport:matchClients', data),
    prepareRows: (data: any) => ipcRenderer.invoke('csvImport:prepareRows', data),
    execute: (data: any) => ipcRenderer.invoke('csvImport:execute', data),
  },

  // V3 Insurance Billing - Authorizations
  authorizations: {
    listByClient: (clientId: number) => ipcRenderer.invoke('authorizations:listByClient', clientId),
    create: (data: any) => ipcRenderer.invoke('authorizations:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('authorizations:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('authorizations:delete', id),
  },

  // V3 Insurance Billing - Claims
  claims: {
    list: (filters?: any) => ipcRenderer.invoke('claims:list', filters),
    get: (id: number) => ipcRenderer.invoke('claims:get', id),
    create: (data: any, lines: any[]) => ipcRenderer.invoke('claims:create', data, lines),
    update: (id: number, data: any) => ipcRenderer.invoke('claims:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('claims:delete', id),
    createFromNotes: (clientId: number, noteIds: number[], method?: string) => ipcRenderer.invoke('claims:createFromNotes', clientId, noteIds, method),
    trackForm: (noteIds: number[]) => ipcRenderer.invoke('claims:trackForm', noteIds),
    printForms: (claimIds: number[]) => ipcRenderer.invoke('claims:printForms', claimIds),
    saveFiles: (claimIds: number[]) => ipcRenderer.invoke('claims:saveFiles', claimIds),
    markSent: (claimIds: number[], method: string) => ipcRenderer.invoke('claims:markSent', claimIds, method),
    submitElectronic: (claimId: number) => ipcRenderer.invoke('claims:submitElectronic', claimId),
    checkAnswers: () => ipcRenderer.invoke('claims:checkAnswers'),
    paymentReports: () => ipcRenderer.invoke('claims:paymentReports'),
    paymentReport: (id: number) => ipcRenderer.invoke('claims:paymentReport', id),
    answer: (claimId: number, answer: any) => ipcRenderer.invoke('claims:answer', claimId, answer),
    fixDenied: (claimId: number, fix: any) => ipcRenderer.invoke('claims:fixDenied', claimId, fix),
    undo: (claimId: number) => ipcRenderer.invoke('claims:undo', claimId),
    generate837P: (claimId: number) => ipcRenderer.invoke('claims:generate837P', claimId),
  },

  // V3 Insurance Billing - Payers
  payers: {
    list: () => ipcRenderer.invoke('payers:list'),
    create: (data: any) => ipcRenderer.invoke('payers:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('payers:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('payers:delete', id),
  },

  // Clearinghouse
  clearinghouse: {
    connect: (type: string, credentials: Record<string, string>) => ipcRenderer.invoke('clearinghouse:connect', type, credentials),
    getStatus: () => ipcRenderer.invoke('clearinghouse:getStatus'),
    disconnect: () => ipcRenderer.invoke('clearinghouse:disconnect'),
    findPayers: (name: string) => ipcRenderer.invoke('clearinghouse:findPayers', name),
  },

  // V3 Insurance - Eligibility Checks
  eligibilityChecks: {
    listByClient: (clientId: number) => ipcRenderer.invoke('eligibilityChecks:listByClient', clientId),
    getLatest: (clientId: number) => ipcRenderer.invoke('eligibilityChecks:getLatest', clientId),
    run: (clientId: number) => ipcRenderer.invoke('eligibilityChecks:run', clientId),
  },

  // V3 Insurance - Denial Codes
  denialCodes: {
    lookup: (code: string) => ipcRenderer.invoke('denialCodes:lookup', code),
    listCommon: () => ipcRenderer.invoke('denialCodes:listCommon'),
  },

  // Onboarding
  onboarding: {
    getStatus: () => ipcRenderer.invoke('onboarding:getStatus'),
  },

  // Audit Log
  auditLog: {
    list: (filters?: any) => ipcRenderer.invoke('auditLog:list', filters),
    create: (data: any) => ipcRenderer.invoke('auditLog:create', data),
    logWarningDismissal: (data: { actionType: string; detail: Record<string, any> }) =>
      ipcRenderer.invoke('auditLog:logWarningDismissal', data),
  },

  // Auto-Update
  update: {
    check: () => ipcRenderer.invoke('update:check'),
    download: (opts?: { backup?: 'made' | 'declined' }) => ipcRenderer.invoke('update:download', opts),
    install: () => ipcRenderer.invoke('update:install'),
    onAvailable: (callback: (info: any) => void) => {
      const handler = (_event: any, info: any) => callback(info);
      ipcRenderer.on('update:available', handler);
      return () => { ipcRenderer.removeListener('update:available', handler); };
    },
    onNotAvailable: (callback: () => void) => {
      const handler = () => callback();
      ipcRenderer.on('update:not-available', handler);
      return () => { ipcRenderer.removeListener('update:not-available', handler); };
    },
    onProgress: (callback: (progress: any) => void) => {
      const handler = (_event: any, progress: any) => callback(progress);
      ipcRenderer.on('update:download-progress', handler);
      return () => { ipcRenderer.removeListener('update:download-progress', handler); };
    },
    onDownloaded: (callback: (info: any) => void) => {
      const handler = (_event: any, info: any) => callback(info);
      ipcRenderer.on('update:downloaded', handler);
      return () => { ipcRenderer.removeListener('update:downloaded', handler); };
    },
    onBackupComplete: (callback: (info: any) => void) => {
      const handler = (_event: any, info: any) => callback(info);
      ipcRenderer.on('update:backup-complete', handler);
      return () => { ipcRenderer.removeListener('update:backup-complete', handler); };
    },
    onBackupFailed: (callback: (info?: { message: string }) => void) => {
      const handler = (_event: any, info: any) => callback(info);
      ipcRenderer.on('update:backup-failed', handler);
      return () => { ipcRenderer.removeListener('update:backup-failed', handler); };
    },
    onDownloadFailed: (callback: (info: { message: string }) => void) => {
      const handler = (_event: any, info: any) => callback(info);
      ipcRenderer.on('update:download-failed', handler);
      return () => { ipcRenderer.removeListener('update:download-failed', handler); };
    },
    onError: (callback: (info: { message: string }) => void) => {
      const handler = (_event: any, info: any) => callback(info);
      ipcRenderer.on('update:error', handler);
      return () => { ipcRenderer.removeListener('update:error', handler); };
    },
  },

  // Shell (open external links in default browser)
  shell: {
    openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),
  },

  // Built-in PDF viewer / editor
  pdfViewer: {
    load: (ref: { kind: string; id: number }) => ipcRenderer.invoke('pdfViewer:load', ref),
    saveEdited: (args: { ref: { kind: string; id: number }; bytes: Uint8Array }) => ipcRenderer.invoke('pdfViewer:saveEdited', args),
    saveCopy: (args: { ref?: { kind: string; id: number } | null; bytes: Uint8Array; name: string }) => ipcRenderer.invoke('pdfViewer:saveCopy', args),
    logPrint: (ref: { kind: string; id: number }) => ipcRenderer.invoke('pdfViewer:logPrint', ref),
    openExternal: (ref: { kind: string; id: number }) => ipcRenderer.invoke('pdfViewer:openExternal', ref),
    pickPdf: () => ipcRenderer.invoke('pdfViewer:pickPdf'),
  },

  // Stripe Payment Integration
  stripe: {
    /** Get or create a Stripe customer for a client */
    getOrCreateCustomer: (clientId: number) =>
      ipcRenderer.invoke('stripe:getOrCreateCustomer', clientId),
    /** Create a payment link for an invoice (opens in browser for client to pay) */
    createPaymentLink: (invoiceId: number, options?: { markSent?: boolean }) =>
      ipcRenderer.invoke('stripe:createPaymentLink', invoiceId, options),
    /** Check if an invoice's payment link has been paid (polling-based) */
    checkPaymentStatus: (invoiceId: number) =>
      ipcRenderer.invoke('stripe:checkPaymentStatus', invoiceId),
    /** Check all outstanding payment links at once (background polling) */
    checkAllPendingPayments: () =>
      ipcRenderer.invoke('stripe:checkAllPendingPayments'),
  },

  // ── Contracted Entities (Pro) ──
  contractedEntities: {
    list: () => ipcRenderer.invoke('contractedEntities:list'),
    get: (id: number) => ipcRenderer.invoke('contractedEntities:get', id),
    create: (data: any) => ipcRenderer.invoke('contractedEntities:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('contractedEntities:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('contractedEntities:delete', id),
    listFeeSchedule: (entityId: number) => ipcRenderer.invoke('contractedEntities:listFeeSchedule', entityId),
    createFeeScheduleEntry: (data: any) => ipcRenderer.invoke('contractedEntities:createFeeScheduleEntry', data),
    updateFeeScheduleEntry: (id: number, data: any) => ipcRenderer.invoke('contractedEntities:updateFeeScheduleEntry', id, data),
    deleteFeeScheduleEntry: (id: number) => ipcRenderer.invoke('contractedEntities:deleteFeeScheduleEntry', id),
    listAppointments: (entityId: number, filters?: any) => ipcRenderer.invoke('contractedEntities:listAppointments', entityId, filters),
    createInvoiceFromAppointments: (entityId: number, appointmentIds: number[], invoiceDate: string, dueDate?: string, noteIds?: number[]) =>
      ipcRenderer.invoke('contractedEntities:createInvoiceFromAppointments', entityId, appointmentIds, invoiceDate, dueDate, noteIds),
  },

  // ── Contractor Patients (Pro) ──
  contractorPatients: {
    list: (entityId: number) => ipcRenderer.invoke('contractorPatients:list', entityId),
    listAll: () => ipcRenderer.invoke('contractorPatients:listAll'),
    get: (id: number) => ipcRenderer.invoke('contractorPatients:get', id),
    create: (data: any) => ipcRenderer.invoke('contractorPatients:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('contractorPatients:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('contractorPatients:delete', id),
  },

  // ── Contractor Notes (Pro) ──
  contractorNotes: {
    list: (contractorPatientId: number) => ipcRenderer.invoke('contractorNotes:list', contractorPatientId),
    get: (id: number) => ipcRenderer.invoke('contractorNotes:get', id),
    create: (data: any) => ipcRenderer.invoke('contractorNotes:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('contractorNotes:update', id, data),
    dischargeDefaults: (contractorPatientId: number) => ipcRenderer.invoke('contractorNotes:dischargeDefaults', contractorPatientId),
  },

  // ── Entity Documents (Pro) ──
  entityDocuments: {
    list: (entityId: number) => ipcRenderer.invoke('entityDocuments:list', entityId),
    upload: (data: { entityId: number; category?: string; appointmentId?: number }) => ipcRenderer.invoke('entityDocuments:upload', data),
    uploadFromPath: (data: { entityId: number; filePath: string; category?: string; appointmentId?: number }) => ipcRenderer.invoke('entityDocuments:uploadFromPath', data),
    open: (documentId: number) => ipcRenderer.invoke('entityDocuments:open', documentId),
    delete: (documentId: number) => ipcRenderer.invoke('entityDocuments:delete', documentId),
    readAsAttachment: (documentId: number) => ipcRenderer.invoke('entityDocuments:readAsAttachment', documentId),
  },

  // ── Pop-out windows (open an app route in its own window) ──
  appWindows: {
    open: (route: string) => ipcRenderer.invoke('appWindows:open', route),
    onClosed: (callback: () => void) => {
      const handler = () => callback();
      ipcRenderer.on('appWindows:closed', handler);
      return () => { ipcRenderer.removeListener('appWindows:closed', handler); };
    },
  },

  // ── UI zoom (top-bar control; ctrl+wheel is handled in the main process) ──
  zoom: {
    get: () => ipcRenderer.invoke('zoom:get'),
    set: (level: number) => ipcRenderer.invoke('zoom:set', level),
    onChanged: (callback: (level: number) => void) => {
      const handler = (_event: any, level: number) => callback(level);
      ipcRenderer.on('zoom:changed', handler);
      return () => { ipcRenderer.removeListener('zoom:changed', handler); };
    },
  },

  // ── Professional Vault (Pro) ──
  vault: {
    list: () => ipcRenderer.invoke('vault:list'),
    upload: (data: any) => ipcRenderer.invoke('vault:upload', data),
    update: (id: number, data: any) => ipcRenderer.invoke('vault:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('vault:delete', id),
    open: (id: number) => ipcRenderer.invoke('vault:open', id),
    getExpiringDocuments: () => ipcRenderer.invoke('vault:getExpiringDocuments'),
    exportCredentialingPacket: (documentIds: number[]) => ipcRenderer.invoke('vault:exportCredentialingPacket', documentIds),
  },

  // ── Compliance Tracking (Pro) ──
  compliance: {
    getByClient: (clientId: number) => ipcRenderer.invoke('compliance:getByClient', clientId),
    updateSettings: (clientId: number, data: any) => ipcRenderer.invoke('compliance:updateSettings', clientId, data),
    incrementVisit: (clientId: number) => ipcRenderer.invoke('compliance:incrementVisit', clientId),
    setVisitCount: (clientId: number, count: number) => ipcRenderer.invoke('compliance:setVisitCount', clientId, count),
    resetProgressCounter: (clientId: number) => ipcRenderer.invoke('compliance:resetProgressCounter', clientId),
    resetRecertCounter: (clientId: number) => ipcRenderer.invoke('compliance:resetRecertCounter', clientId),
    setRecertDue: (clientId: number, dueDate: string) => ipcRenderer.invoke('compliance:setRecertDue', clientId, dueDate),
    listRecertsDue: (throughDate: string) => ipcRenderer.invoke('compliance:listRecertsDue', throughDate),
    updateSignatureStatus: (clientId: number, status: string) => ipcRenderer.invoke('compliance:updateSignatureStatus', clientId, status),
    clearEvalGate: (clientId: number, cleared: boolean) => ipcRenderer.invoke('compliance:clearEvalGate', clientId, cleared),
    getAlerts: () => ipcRenderer.invoke('compliance:getAlerts'),
    getDueItems: (clientId: number) => ipcRenderer.invoke('compliance:getDueItems', clientId),
  },

  // ── Mileage Tracking (Pro) ──
  mileage: {
    list: (filters?: any) => ipcRenderer.invoke('mileage:list', filters),
    create: (data: any) => ipcRenderer.invoke('mileage:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('mileage:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('mileage:delete', id),
    getSummary: (startDate: string, endDate: string) => ipcRenderer.invoke('mileage:getSummary', startDate, endDate),
    exportCsv: (startDate: string, endDate: string) => ipcRenderer.invoke('mileage:exportCsv', startDate, endDate),
  },

  // ── Communication Log (Pro) ──
  communicationLog: {
    list: (clientId: number) => ipcRenderer.invoke('communicationLog:list', clientId),
    create: (data: any) => ipcRenderer.invoke('communicationLog:create', data),
    delete: (id: number) => ipcRenderer.invoke('communicationLog:delete', id),
  },

  // ── Physician Directory ──
  physicians: {
    list: (filters?: { search?: string; favoritesOnly?: boolean }) => ipcRenderer.invoke('physicians:list', filters),
    get: (id: number) => ipcRenderer.invoke('physicians:get', id),
    create: (data: any) => ipcRenderer.invoke('physicians:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('physicians:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('physicians:delete', id),
    search: (query: string) => ipcRenderer.invoke('physicians:search', query),
  },

  // ── Intake Forms ──
  intakeForms: {
    listTemplates: () => ipcRenderer.invoke('intakeForms:listTemplates'),
    getTemplate: (id: number) => ipcRenderer.invoke('intakeForms:getTemplate', id),
    updateTemplate: (id: number, data: any) => ipcRenderer.invoke('intakeForms:updateTemplate', id, data),
    resetTemplate: (slug: string) => ipcRenderer.invoke('intakeForms:resetTemplate', slug),
    generatePdf: (data: { templateIds: number[]; clientId?: number; fillable?: boolean }) => ipcRenderer.invoke('intakeForms:generatePdf', data),
    savePdf: (data: { base64Pdf: string; filename: string }) => ipcRenderer.invoke('intakeForms:savePdf', data),
    prepareEmail: (data: { templateIds: number[]; clientId?: number; fillable?: boolean }) => ipcRenderer.invoke('intakeForms:prepareEmail', data),
    email: (data: { templateIds: number[]; clientId?: number; fillable?: boolean; to: string; subject: string; bodyText: string }) => ipcRenderer.invoke('intakeForms:email', data),
    reorderTemplates: (ids: number[]) => ipcRenderer.invoke('intakeForms:reorderTemplates', ids),
    uploadPdf: (opts?: { name?: string; active?: boolean }) => ipcRenderer.invoke('intakeForms:uploadPdf', opts),
    replacePdf: (id: number) => ipcRenderer.invoke('intakeForms:replacePdf', id),
    scanPdfFields: (id: number) => ipcRenderer.invoke('intakeForms:scanPdfFields', id),
    saveFieldMap: (id: number, map: Record<string, string>) => ipcRenderer.invoke('intakeForms:saveFieldMap', id, map),
    deleteOwnPdf: (id: number) => ipcRenderer.invoke('intakeForms:deleteOwnPdf', id),
    openPdf: (id: number) => ipcRenderer.invoke('intakeForms:openPdf', id),
    fax: (data: { templateIds: number[]; clientId: number; faxNumber: string; recipientName?: string; coverNote?: string; saveFaxToClient?: boolean; abn?: { service: string; reason: string; cost: string; idNumber?: string; additionalInfo?: string } | null }) => ipcRenderer.invoke('intakeForms:fax', data),
    previewAbn: (data: { clientId: number; abn: { service: string; reason: string; cost: string; idNumber?: string; additionalInfo?: string } }) => ipcRenderer.invoke('intakeForms:previewAbn', data),
    buildAbnPdf: (data: { clientId: number; abn: { service: string; reason: string; cost: string; idNumber?: string; additionalInfo?: string } }) => ipcRenderer.invoke('intakeForms:buildAbnPdf', data),
    checkAbn: (abn: { service: string; reason: string; cost: string; idNumber?: string }) => ipcRenderer.invoke('intakeForms:checkAbn', abn),
  },
  // ── Intake Email template (Pro) ──
  intakeEmail: {
    getConfig: () => ipcRenderer.invoke('intakeEmail:getConfig'),
    saveConfig: (cfg: { subject?: string; body?: string }) => ipcRenderer.invoke('intakeEmail:saveConfig', cfg),
  },
  // ── Sent Messages log ──
  messages: {
    listSent: (opts?: { limit?: number; offset?: number }) => ipcRenderer.invoke('messages:listSent', opts),
  },
  // ── Email a bundle of client documents ──
  clientDocuments: {
    emailBundle: (data: { clientId: number; to: string; subject: string; bodyText: string; specs: any[] }) => ipcRenderer.invoke('clientDocuments:emailBundle', data),
  },

  // ── Fax ──
  fax: {
    send: (data: { documentId?: number; docType?: 'eval' | 'note' | 'document'; documents?: Array<{ id: number; type: 'eval' | 'note' | 'document' }>; physicianId?: number; faxNumber: string; clientId?: number; requestSignature?: boolean; recipientName?: string; coverNote?: string }) => ipcRenderer.invoke('fax:send', data),
    getStatus: (faxLogId: number) => ipcRenderer.invoke('fax:getStatus', faxLogId),
    listInbox: () => ipcRenderer.invoke('fax:listInbox'),
    listOutbox: () => ipcRenderer.invoke('fax:listOutbox'),
    listTracked: (opts?: { days?: number }) => ipcRenderer.invoke('fax:listTracked', opts),
    markReturned: (args: { faxLogId: number; returned: boolean; note?: string }) => ipcRenderer.invoke('fax:markReturned', args),
    retry: (faxLogId: number) => ipcRenderer.invoke('fax:retry', faxLogId),
    retrieveFax: (providerFaxId: string) => ipcRenderer.invoke('fax:retrieveFax', providerFaxId),
    matchToClient: (faxLogId: number, clientId: number) => ipcRenderer.invoke('fax:matchToClient', faxLogId, clientId),
    getOutboundByClient: (clientId: number) => ipcRenderer.invoke('faxLog:getOutboundByClient', clientId),
    saveToChart: (data: { faxLogId: number; clientId: number; category: string; linkToOutboundFaxId?: number }) => ipcRenderer.invoke('fax:saveToChart', data),
    pollStatuses: () => ipcRenderer.invoke('fax:pollStatuses'),
    getInboundSuggestions: () => ipcRenderer.invoke('fax:getInboundSuggestions'),
    dismissInboundSuggestion: (faxLogId: number) => ipcRenderer.invoke('fax:dismissInboundSuggestion', faxLogId),
    pollInbox: () => ipcRenderer.invoke('fax:pollInbox'),
    // Provider management
    setProvider: (type: string, credentials: Record<string, string>) => ipcRenderer.invoke('fax:setProvider', type, credentials),
    getProviderStatus: () => ipcRenderer.invoke('fax:getProviderStatus'),
    testProvider: () => ipcRenderer.invoke('fax:testProvider'),
    removeProvider: () => ipcRenderer.invoke('fax:removeProvider'),
  },

  // ── Email (Pro) ──
  email: {
    send: (params: { to: string; cc?: string; subject: string; bodyText: string; bodyHtml?: string; attachments?: Array<{ fileName: string; contentBase64: string; contentType?: string }>; replyTo?: string; clientId?: number }) => ipcRenderer.invoke('email:send', params),
    setProvider: (type: string, credentials: Record<string, string>) => ipcRenderer.invoke('email:setProvider', type, credentials),
    getProviderStatus: () => ipcRenderer.invoke('email:getProviderStatus'),
    testProvider: () => ipcRenderer.invoke('email:testProvider'),
    removeProvider: () => ipcRenderer.invoke('email:removeProvider'),
  },

  // ── SMS / Text Messaging (Pro) ──
  sms: {
    setProvider: (type: string, credentials: Record<string, string>) => ipcRenderer.invoke('sms:setProvider', type, credentials),
    getProviderStatus: () => ipcRenderer.invoke('sms:getProviderStatus'),
    testProvider: () => ipcRenderer.invoke('sms:testProvider'),
    removeProvider: () => ipcRenderer.invoke('sms:removeProvider'),
    pollInbox: () => ipcRenderer.invoke('sms:pollInbox'),
  },

  // ── Appointment Reminders (Pro) ──
  reminders: {
    runDue: () => ipcRenderer.invoke('reminders:runDue'),
    sendForAppointment: (appointmentId: number) => ipcRenderer.invoke('reminders:sendForAppointment', appointmentId),
    getConfig: () => ipcRenderer.invoke('reminders:getConfig'),
    saveConfig: (cfg: { leadHours?: number; smsTemplate?: string; emailSubject?: string; emailBody?: string; defaultMeetingLink?: string }) => ipcRenderer.invoke('reminders:saveConfig', cfg),
  },

  // ── Waitlist (Pro) ──
  waitlist: {
    list: (filters?: { status?: string; discipline?: string }) => ipcRenderer.invoke('waitlist:list', filters),
    create: (data: any) => ipcRenderer.invoke('waitlist:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('waitlist:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('waitlist:delete', id),
    search: (query: string) => ipcRenderer.invoke('waitlist:search', query),
    convertToClient: (id: number) => ipcRenderer.invoke('waitlist:convertToClient', id),
    linkClient: (waitlistId: number, clientId: number) => ipcRenderer.invoke('waitlist:linkClient', waitlistId, clientId),
    count: () => ipcRenderer.invoke('waitlist:count'),
    contactLog: {
      list: (waitlistId: number) => ipcRenderer.invoke('waitlist:contactLog:list', waitlistId),
      create: (data: { waitlist_id: number; contacted_at?: string; note?: string }) =>
        ipcRenderer.invoke('waitlist:contactLog:create', data),
      update: (id: number, data: { contacted_at?: string; note?: string }) =>
        ipcRenderer.invoke('waitlist:contactLog:update', id, data),
      delete: (id: number) => ipcRenderer.invoke('waitlist:contactLog:delete', id),
    },
  },

  // ── Dashboard ──
  dashboard: {
    getBasicAlerts: () => ipcRenderer.invoke('dashboard:getBasicAlerts'),
    getOverview: () => ipcRenderer.invoke('dashboard:getOverview'),
    getAnalytics: (filters?: { startDate?: string; endDate?: string; monthsBack?: number }) => ipcRenderer.invoke('dashboard:getAnalytics', filters),
    getOutstandingBalance: () => ipcRenderer.invoke('dashboard:getOutstandingBalance'),
    getOutstandingBreakdown: () => ipcRenderer.invoke('dashboard:getOutstandingBreakdown'),
  },

  // ── Data Integrity ──
  integrity: {
    runCheck: () => ipcRenderer.invoke('integrity:runCheck'),
    verifyAuditChain: () => ipcRenderer.invoke('integrity:verifyAuditChain'),
    startupCheck: () => ipcRenderer.invoke('integrity:startupCheck'),
  },

  // ── Reports (Pro) ──
  reports: {
    yearEndSummary: (year: number) => ipcRenderer.invoke('reports:yearEndSummary', year),
    exportYearEnd: (year: number, format: string) => ipcRenderer.invoke('reports:exportYearEnd', year, format),
  },

  // ── Direct Access Rules ──
  directAccess: {
    requiresReferral: (state: string, discipline: string) => ipcRenderer.invoke('directAccess:requiresReferral', state, discipline),
    getRules: () => ipcRenderer.invoke('directAccess:getRules'),
  },

  // Client Discounts & Packages
  clientDiscounts: {
    listByClient: (clientId: number) => ipcRenderer.invoke('clientDiscounts:listByClient', clientId),
    getActive: (clientId: number) => ipcRenderer.invoke('clientDiscounts:getActive', clientId),
    create: (data: any) => ipcRenderer.invoke('clientDiscounts:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('clientDiscounts:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('clientDiscounts:delete', id),
    incrementUsage: (id: number, count?: number) => ipcRenderer.invoke('clientDiscounts:incrementUsage', id, count),
    decrementUsage: (id: number, count?: number) => ipcRenderer.invoke('clientDiscounts:decrementUsage', id, count),
  },
  discountTemplates: {
    list: () => ipcRenderer.invoke('discountTemplates:list'),
    create: (data: any) => ipcRenderer.invoke('discountTemplates:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('discountTemplates:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('discountTemplates:delete', id),
  },

  // ── Dashboard Scratchpad ──
  scratchpad: {
    get: () => ipcRenderer.invoke('scratchpad:get'),
    save: (content: string) => ipcRenderer.invoke('scratchpad:save', content),
  },

  // ── Dashboard Todos ──
  dashboardTodos: {
    list: () => ipcRenderer.invoke('dashboardTodos:list'),
    create: (text: string) => ipcRenderer.invoke('dashboardTodos:create', text),
    update: (id: number, data: any) => ipcRenderer.invoke('dashboardTodos:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('dashboardTodos:delete', id),
    search: (query: string) => ipcRenderer.invoke('dashboardTodos:search', query),
    reorder: (items: Array<{ id: number; position: number }>) => ipcRenderer.invoke('dashboardTodos:reorder', items),
    listIncomplete: () => ipcRenderer.invoke('dashboardTodos:listIncomplete'),
  },

  // ── Calendar Blocks (admin time blocks) ──
  calendarBlocks: {
    list: (filters?: { startDate?: string; endDate?: string }) => ipcRenderer.invoke('calendarBlocks:list', filters),
    create: (data: any) => ipcRenderer.invoke('calendarBlocks:create', data),
    delete: (id: number) => ipcRenderer.invoke('calendarBlocks:delete', id),
    update: (id: number, data: any) => ipcRenderer.invoke('calendarBlocks:update', id, data),
    deleteAndRestore: (id: number) => ipcRenderer.invoke('calendarBlocks:deleteAndRestore', id),
  },

  // ── Calendar import (read-only: Google Calendar's secret iCal address, other feeds, .ics files) ──
  calendarSync: {
    status: () => ipcRenderer.invoke('calendarSync:status'),
    connect: (url: string) => ipcRenderer.invoke('calendarSync:connect', url),
    disconnect: () => ipcRenderer.invoke('calendarSync:disconnect'),
    syncNow: () => ipcRenderer.invoke('calendarSync:syncNow'),
    setNotify: (on: boolean) => ipcRenderer.invoke('calendarSync:setNotify', on),
    importFile: () => ipcRenderer.invoke('calendarSync:importFile'),
    review: () => ipcRenderer.invoke('calendarSync:review'),
    reviewCount: () => ipcRenderer.invoke('calendarSync:reviewCount'),
    pendingInRange: (range: { startDate: string; endDate: string }) => ipcRenderer.invoke('calendarSync:pendingInRange', range),
    get: (id: number) => ipcRenderer.invoke('calendarSync:get', id),
    linkVisit: (id: number, appointmentId: number) => ipcRenderer.invoke('calendarSync:linkVisit', id, appointmentId),
    makeEvent: (id: number, title?: string) => ipcRenderer.invoke('calendarSync:makeEvent', id, title),
    visitToEvent: (appointmentId: number) => ipcRenderer.invoke('calendarSync:visitToEvent', appointmentId),
    ignore: (id: number) => ipcRenderer.invoke('calendarSync:ignore', id),
    okOverlap: (id: number) => ipcRenderer.invoke('calendarSync:okOverlap', id),
    onChanged: (callback: () => void) => {
      const handler = () => callback();
      ipcRenderer.on('calendarSync:changed', handler);
      return () => { ipcRenderer.removeListener('calendarSync:changed', handler); };
    },
    onOpenReview: (callback: () => void) => {
      const handler = () => callback();
      ipcRenderer.on('calendarSync:openReview', handler);
      return () => { ipcRenderer.removeListener('calendarSync:openReview', handler); };
    },
  },

  // ── Quick Links ──
  quickLinks: {
    list: () => ipcRenderer.invoke('quickLinks:list'),
    create: (data: any) => ipcRenderer.invoke('quickLinks:create', data),
    update: (id: number, data: any) => ipcRenderer.invoke('quickLinks:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('quickLinks:delete', id),
  },

  // Good Faith Estimates (No Surprises Act)
  gfe: {
    generate: (data: any) => ipcRenderer.invoke('gfe:generate', data),
    save: (data: any) => ipcRenderer.invoke('gfe:save', data),
    list: (clientId: number) => ipcRenderer.invoke('gfe:list', clientId),
    get: (id: number) => ipcRenderer.invoke('gfe:get', id),
  },

  // Dev tools (temporary)
  dev: {
    seedDemoData: () => ipcRenderer.invoke('dev:seedDemoData'),
    setTier: (tier: string) => ipcRenderer.invoke('dev:setTier', tier),
  },
};

contextBridge.exposeInMainWorld('api', api);
