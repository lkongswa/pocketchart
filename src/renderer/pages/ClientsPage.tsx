import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Search, Plus, Users, Eye, Tag, FileText, ClipboardList, Receipt, Building2, Calendar as CalendarIcon, Pencil } from 'lucide-react';
import type { Client, ClientStatus, Discipline, ContractorPatient, ContractorPatientRow } from '../../shared/types';
import ClientFormModal from '../components/ClientFormModal';
import ContractorPatientEditModal from '../components/ContractorPatientEditModal';
import TrialExpiredModal from '../components/TrialExpiredModal';
import ContextMenu, { type ContextMenuItem } from '../components/ContextMenu';
import { useTrialGuard } from '../hooks/useTrialGuard';
import { useLocalPreference } from '../hooks/useLocalPreference';
import { useTier } from '../hooks/useTier';
import { dxProblems, dxProblemText } from '../../shared/dxCheck';

const statusBadgeClass: Record<ClientStatus, string> = {
  active: 'badge-active',
  discharged: 'badge-discharged',
  hold: 'badge-hold',
};

const statusLabel: Record<ClientStatus, string> = {
  active: 'Active',
  discharged: 'Discharged',
  hold: 'On Hold',
};

const disciplineBadgeClass: Record<Discipline, string> = {
  PT: 'badge-pt',
  OT: 'badge-ot',
  ST: 'badge-st',
  MFT: 'badge-mft',
};

type ViewMode = 'clients' | 'contracts';

const ClientsPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { guardAction, showExpiredModal, dismissExpiredModal } = useTrialGuard();
  const { hasFeature } = useTier();
  const canAccessContracts = hasFeature('contractor_module');

  // Tab state persists across launches so each user lands on the view they last used.
  const [viewMode, setViewMode] = useLocalPreference<ViewMode>('clients-page-tab', 'clients');

  const [clients, setClients] = useState<Client[]>([]);
  const [contractPatients, setContractPatients] = useState<ContractorPatientRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [disciplineFilter, setDisciplineFilter] = useState<string>('');
  const [modalOpen, setModalOpen] = useState(false);
  const [discountClientIds, setDiscountClientIds] = useState<Set<number>>(new Set());
  const [editingContractorPatient, setEditingContractorPatient] = useState<ContractorPatient | null>(null);

  // Compliance badges state
  const [clientAlerts, setClientAlerts] = useState<Map<number, string[]>>(new Map());

  // Context menu state
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; client: Client } | null>(null);

  // Auto-open modal for waitlist conversion
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('fromWaitlist') === '1') {
      setModalOpen(true);
      // Clean the URL param without triggering navigation
      navigate('/clients', { replace: true });
    }
  }, [location.search]);

  // Open the Add Client form straight away (dashboard "New client", getting-started "Add Client").
  useEffect(() => {
    if ((location.state as { openNewClient?: boolean } | null)?.openNewClient) {
      window.history.replaceState({}, ''); // so coming back to this page does not reopen the form
      if (!guardAction()) return; // same trial guard as this page's own Add Client button
      setViewMode('clients');
      setModalOpen(true);
    }
  }, [location.state]);

  const loadClients = useCallback(async () => {
    setLoading(true);
    try {
      const filters: { status?: string; discipline?: string; search?: string } = {};
      if (statusFilter) filters.status = statusFilter;
      if (disciplineFilter) filters.discipline = disciplineFilter;
      if (search.trim()) filters.search = search.trim();
      const data = await window.api.clients.list(filters);
      setClients(data);

      // Load which clients have active discounts
      const ids = new Set<number>();
      for (const c of data) {
        try {
          const d = await window.api.clientDiscounts.getActive(c.id);
          if (d && d.length > 0) ids.add(c.id);
        } catch { /* ignore */ }
      }
      setDiscountClientIds(ids);

      // Load compliance alerts for badges
      try {
        const alertData = await window.api.dashboard.getBasicAlerts();
        const alertMap = new Map<number, string[]>();
        const addAlert = (clientId: number, alertType: string) => {
          const existing = alertMap.get(clientId) || [];
          if (!existing.includes(alertType)) existing.push(alertType);
          alertMap.set(clientId, existing);
        };
        for (const a of (alertData.complianceAlerts || [])) addAlert(a.client_id, a.alert_type || 'compliance');
        for (const o of (alertData.expiringOrders || [])) addAlert(o.client_id, 'order_expiring');
        for (const a of (alertData.authorizationAlerts || [])) addAlert(a.client_id, 'auth_low');
        for (const n of (alertData.unsignedNotes || [])) addAlert(n.client_id, 'unsigned_note');
        setClientAlerts(alertMap);
      } catch { /* alerts are advisory, don't block page */ }
    } catch (err) {
      console.error('Failed to load clients:', err);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, disciplineFilter, search]);

  const loadContractPatients = useCallback(async () => {
    if (!canAccessContracts) {
      setContractPatients([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const rows = await window.api.contractorPatients.listAll();
      setContractPatients(rows);
    } catch (err) {
      console.error('Failed to load contract patients:', err);
      setContractPatients([]);
    } finally {
      setLoading(false);
    }
  }, [canAccessContracts]);

  useEffect(() => {
    if (viewMode === 'clients') {
      loadClients();
    } else {
      loadContractPatients();
    }
  }, [viewMode, loadClients, loadContractPatients]);

  const handleClientSaved = () => {
    loadClients();
  };

  const formatDate = (dateStr: string): string => {
    if (!dateStr) return '--';
    try {
      // Handle both date-only ("2025-01-15") and datetime ("2025-01-15 14:30:00") strings.
      // The datetime form is the database's own timestamp, which is UTC: mark it as UTC so
      // the local day shows (otherwise an evening change read as the next day).
      const normalized = dateStr.includes('T')
        ? dateStr
        : dateStr.includes(' ')
          ? dateStr.replace(' ', 'T') + 'Z'
          : dateStr + 'T00:00:00';
      return new Date(normalized).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    } catch {
      return dateStr;
    }
  };

  const getContextMenuItems = (client: Client): ContextMenuItem[] => [
    { label: 'New Note', icon: <FileText size={14} />, onClick: () => navigate(`/clients/${client.id}/note/new`) },
    { label: 'New Eval', icon: <ClipboardList size={14} />, onClick: () => navigate(`/clients/${client.id}/eval/new`) },
    { label: 'View Chart', icon: <Eye size={14} />, onClick: () => navigate(`/clients/${client.id}`) },
    { label: 'Generate Superbill', icon: <Receipt size={14} />, onClick: () => navigate(`/clients/${client.id}/superbill`), dividerBefore: true },
  ];

  // Helper: render compliance alert dots for a client
  const renderAlertDots = (clientId: number) => {
    const alerts = clientAlerts.get(clientId);
    if (!alerts || alerts.length === 0) return null;
    const hasOverdue = alerts.some(a => a.includes('overdue'));
    const hasDueSoon = alerts.some(a => a.includes('due') && !a.includes('overdue'));
    const hasUnsigned = alerts.includes('unsigned_note');
    const hasAuth = alerts.includes('auth_low');
    const hasOrder = alerts.includes('order_expiring');
    return (
      <>
        {hasOverdue && <span className="w-2 h-2 rounded-full bg-red-500 flex-shrink-0" title="Compliance item overdue" />}
        {(hasDueSoon || hasOrder || hasAuth) && !hasOverdue && <span className="w-2 h-2 rounded-full bg-amber-400 flex-shrink-0" title="Compliance item due soon" />}
        {hasUnsigned && <span className="w-1.5 h-1.5 rounded-full bg-blue-400 flex-shrink-0" title="Has unsigned notes" />}
      </>
    );
  };

  // Filter contract patients in-memory by the same search box (entity/MRN included).
  const filteredContractPatients = contractPatients.filter((p) => {
    const q = search.toLowerCase().trim();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      (p.mrn || '').toLowerCase().includes(q) ||
      (p.entity_name || '').toLowerCase().includes(q) ||
      (p.phone || '').toLowerCase().includes(q)
    );
  });

  const formatVisitDate = (dateStr: string | null): string => {
    if (!dateStr) return 'Never';
    try {
      const d = new Date(dateStr + 'T00:00:00');
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    } catch {
      return dateStr;
    }
  };

  return (
    <div className="p-6">
      {/* Header */}
      <div className="page-header">
        <h1 className="page-title">{viewMode === 'clients' ? 'Clients' : 'Contract Patients'}</h1>
        {viewMode === 'clients' && (
          <button className="btn-primary gap-2" onClick={() => { if (guardAction()) setModalOpen(true); }}>
            <Plus size={18} />
            Add Client
          </button>
        )}
        {viewMode === 'contracts' && (
          <button className="btn-secondary gap-2" onClick={() => navigate('/entities')}>
            <Building2 size={18} />
            Manage Contracted Agencies
          </button>
        )}
      </div>

      {/* Tab toggle: My Clients ↔ Contract Patients */}
      <div className="flex items-center gap-2 mb-4">
        <div className="inline-flex bg-gray-100 rounded-lg p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('clients')}
            className={`px-3 py-1.5 text-sm font-medium rounded-md transition-all duration-150 flex items-center gap-1.5 ${
              viewMode === 'clients'
                ? 'bg-white text-[var(--color-text)] shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
            }`}
          >
            <Users size={14} />
            My Clients
            <span className="text-[10px] opacity-60">{viewMode === 'clients' ? `(${clients.length})` : ''}</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('contracts')}
            className={`px-3 py-1.5 text-sm font-medium rounded-md transition-all duration-150 flex items-center gap-1.5 ${
              viewMode === 'contracts'
                ? 'bg-white text-[var(--color-text)] shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
            }`}
          >
            <Building2 size={14} />
            Contract Patients
            <span className="text-[10px] opacity-60">{viewMode === 'contracts' ? `(${contractPatients.length})` : ''}</span>
          </button>
        </div>
      </div>

      {/* Filters Row */}
      <div className="flex items-center gap-4 mb-6">
        {/* Search */}
        <div className="relative flex-1 max-w-md">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-text-secondary)]"
          />
          <input
            type="text"
            className="input pl-9"
            placeholder={viewMode === 'clients' ? 'Search clients by name...' : 'Search patients, MRN, agency...'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {/* Status + Discipline filters only apply to the client roster */}
        {viewMode === 'clients' && (
          <>
            <select
              className="select-bare w-auto text-xs py-1.5 px-3"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All Statuses</option>
              <option value="active">Active</option>
              <option value="discharged">Discharged</option>
              <option value="hold">On Hold</option>
            </select>

            <select
              className="select-bare w-auto text-xs py-1.5 px-3"
              value={disciplineFilter}
              onChange={(e) => setDisciplineFilter(e.target.value)}
            >
              <option value="">All Disciplines</option>
              <option value="PT">PT</option>
              <option value="OT">OT</option>
              <option value="ST">ST</option>
            </select>
          </>
        )}
      </div>

      {/* Client Table — only when viewing the client roster */}
      {viewMode === 'clients' && (
        loading ? (
        <div className="card p-12 text-center text-[var(--color-text-secondary)]">
          Loading clients...
        </div>
      ) : clients.length === 0 ? (
        <div className="card p-12 text-center">
          <Users size={48} className="mx-auto text-[var(--color-text-secondary)] mb-4 opacity-40" />
          <h3 className="text-lg font-semibold text-[var(--color-text)] mb-2">No clients found</h3>
          <p className="text-sm text-[var(--color-text-secondary)] mb-6">
            {search || statusFilter || disciplineFilter
              ? 'Try adjusting your search or filters.'
              : 'Get started by adding your first client.'}
          </p>
          <button className="btn-primary gap-2" onClick={() => { if (guardAction()) setModalOpen(true); }}>
            <Plus size={18} />
            Add Client
          </button>
        </div>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full">
            <thead>
              <tr className="border-b border-[var(--color-border)]">
                <th className="table-header">Name</th>
                <th className="table-header">DOB</th>
                <th className="table-header">Discipline</th>
                <th className="table-header">Diagnosis</th>
                <th className="table-header">Status</th>
                <th className="table-header">Last Updated</th>
                <th className="table-header">Actions</th>
              </tr>
            </thead>
            <tbody>
              {clients.map((client) => (
                <tr
                  key={client.id}
                  className="group border-b border-[var(--color-border)] last:border-b-0 hover:bg-gray-50/50 cursor-pointer transition-colors"
                  onClick={() => navigate(`/clients/${client.id}`)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu({ x: e.clientX, y: e.clientY, client });
                  }}
                >
                  <td className="table-cell font-medium">
                    <span className="flex items-center gap-1.5">
                      {client.last_name}, {client.first_name}
                      {(!client.dob || !client.primary_dx_code) && (
                        <span className="w-2 h-2 rounded-full bg-red-400 flex-shrink-0" title="Chart incomplete — missing required fields" />
                      )}
                      {renderAlertDots(client.id)}
                      {discountClientIds.has(client.id) && (
                        <span title="Active discount/package"><Tag size={12} className="text-emerald-500 flex-shrink-0" /></span>
                      )}
                    </span>
                  </td>
                  <td className="table-cell text-[var(--color-text-secondary)]">
                    {client.dob ? (() => { try { const d = new Date(client.dob + 'T00:00:00'); return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`; } catch { return client.dob; } })() : '--'}
                  </td>
                  <td className="table-cell">
                    <span className={disciplineBadgeClass[client.discipline]}>
                      {client.discipline}
                    </span>
                  </td>
                  <td className="table-cell text-[var(--color-text-secondary)]">
                    {client.primary_dx_description || client.primary_dx_code || '--'}
                    {client.status !== 'discharged' && dxProblems(client).length > 0 && (
                      <span
                        className="ml-2 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[11px] font-medium whitespace-nowrap"
                        title={`${dxProblems(client).map(dxProblemText).join('. ')}. Open the chart to fix it.`}
                      >
                        Check dx code
                      </span>
                    )}
                  </td>
                  <td className="table-cell">
                    <span className={statusBadgeClass[client.status]}>
                      {statusLabel[client.status]}
                    </span>
                  </td>
                  <td className="table-cell text-[var(--color-text-secondary)]">
                    {formatDate(client.updated_at)}
                  </td>
                  <td className="table-cell">
                    <div className="flex items-center gap-1">
                      <button
                        className="btn-ghost p-1.5 opacity-0 group-hover:opacity-100 transition-opacity"
                        title="New Note"
                        onClick={(e) => { e.stopPropagation(); navigate(`/clients/${client.id}/note/new`); }}
                      >
                        <FileText size={14} />
                      </button>
                      <button
                        className="btn-ghost p-1.5 opacity-0 group-hover:opacity-100 transition-opacity"
                        title="New Eval"
                        onClick={(e) => { e.stopPropagation(); navigate(`/clients/${client.id}/eval/new`); }}
                      >
                        <ClipboardList size={14} />
                      </button>
                      <button
                        className="btn-ghost p-1.5"
                        title="View Chart"
                        onClick={(e) => { e.stopPropagation(); navigate(`/clients/${client.id}`); }}
                      >
                        <Eye size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
      )}

      {/* Contract Patients Table */}
      {viewMode === 'contracts' && (
        !canAccessContracts ? (
          <div className="card p-12 text-center">
            <Building2 size={48} className="mx-auto text-[var(--color-text-secondary)] mb-4 opacity-40" />
            <h3 className="text-lg font-semibold text-[var(--color-text)] mb-2">Contract Patients needs an active license</h3>
            <p className="text-sm text-[var(--color-text-secondary)] mb-6">
              Manage patient rosters for SNFs, home health agencies, and other contracted agencies.
            </p>
            <button className="btn-primary" onClick={() => navigate('/settings')}>
              Activate PocketChart
            </button>
          </div>
        ) : loading ? (
          <div className="card p-12 text-center text-[var(--color-text-secondary)]">
            Loading contract patients...
          </div>
        ) : filteredContractPatients.length === 0 ? (
          <div className="card p-12 text-center">
            <Building2 size={48} className="mx-auto text-[var(--color-text-secondary)] mb-4 opacity-40" />
            <h3 className="text-lg font-semibold text-[var(--color-text)] mb-2">
              {search ? 'No matching patients' : 'No contract patients yet'}
            </h3>
            <p className="text-sm text-[var(--color-text-secondary)] mb-6">
              {search
                ? 'Try a different search term, or clear the search to see all patients.'
                : 'Patients get added automatically when you schedule a contracted-agency appointment.'}
            </p>
            <button className="btn-secondary gap-2" onClick={() => navigate('/entities')}>
              <Building2 size={18} /> Manage Contracted Agencies
            </button>
          </div>
        ) : (
          <div className="card overflow-hidden">
            <table className="w-full">
              <thead>
                <tr className="border-b border-[var(--color-border)]">
                  <th className="table-header">Patient</th>
                  <th className="table-header">MRN</th>
                  <th className="table-header">Agency</th>
                  <th className="table-header">Phone</th>
                  <th className="table-header">Last Visit</th>
                  <th className="table-header" title="Completed visits / upcoming scheduled">Visits</th>
                  <th className="table-header">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredContractPatients.map((p) => (
                  <tr
                    key={p.id}
                    className="group border-b border-[var(--color-border)] last:border-b-0 hover:bg-gray-50/50 cursor-pointer transition-colors"
                    onClick={() => navigate(`/contract-patients/${p.id}`)}
                    title="Open this patient's chart"
                  >
                    <td className="table-cell font-medium">{p.name}</td>
                    <td className="table-cell font-mono text-[var(--color-text-secondary)] text-xs">{p.mrn || '--'}</td>
                    <td className="table-cell">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-purple-50 text-purple-700 text-xs font-medium hover:bg-purple-100 transition-colors"
                        title="Open this agency's contract page"
                        onClick={(e) => { e.stopPropagation(); navigate(`/entities/${p.entity_id}`); }}
                      >
                        <Building2 size={11} /> {p.entity_name || '—'}
                      </button>
                    </td>
                    <td className="table-cell text-[var(--color-text-secondary)] text-sm">{p.phone || '--'}</td>
                    <td className="table-cell text-[var(--color-text-secondary)] text-sm">{formatVisitDate(p.last_visit_date)}</td>
                    <td className="table-cell text-sm">
                      <span className="text-[var(--color-text)] font-medium" title="Completed visits">{p.visit_count}</span>
                      {p.upcoming_count > 0 && (
                        <span className="ml-1.5 text-[10px] text-blue-600 font-medium" title={`${p.upcoming_count} upcoming scheduled`}>
                          +{p.upcoming_count}
                        </span>
                      )}
                    </td>
                    <td className="table-cell">
                      <div className="flex items-center gap-1">
                        <button
                          className="btn-ghost p-1.5 opacity-0 group-hover:opacity-100 transition-opacity"
                          title="Edit patient (DOB, MRN, phone, notes)"
                          onClick={(e) => { e.stopPropagation(); setEditingContractorPatient(p); }}
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          className="btn-ghost p-1.5 opacity-0 group-hover:opacity-100 transition-opacity"
                          title="Schedule appointment"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate('/calendar', {
                              state: {
                                prefillAppt: {
                                  entity_id: p.entity_id,
                                  contractor_patient_id: p.id,
                                  contractor_patient_name: p.name,
                                },
                              },
                            });
                          }}
                        >
                          <CalendarIcon size={14} />
                        </button>
                        <button
                          className="btn-ghost p-1.5"
                          title="Open chart"
                          onClick={(e) => { e.stopPropagation(); navigate(`/contract-patients/${p.id}`); }}
                        >
                          <Eye size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {/* Right-click context menu */}
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={getContextMenuItems(contextMenu.client)}
          onClose={() => setContextMenu(null)}
        />
      )}

      {/* Add Client Modal */}
      <ClientFormModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onSave={handleClientSaved}
      />

      {/* Edit contractor patient modal — launched from the pencil icon on Contract Patients rows. */}
      <ContractorPatientEditModal
        patient={editingContractorPatient}
        onClose={() => setEditingContractorPatient(null)}
        onSaved={(updated) => {
          setContractPatients(prev => prev.map(p =>
            p.id === updated.id
              // Preserve the joined / computed columns the row needs (entity_name, visit counts).
              ? { ...p, name: updated.name, dob: updated.dob, mrn: updated.mrn, phone: updated.phone, address: updated.address, notes: updated.notes }
              : p
          ));
        }}
      />

      {/* Trial Expired Modal */}
      {showExpiredModal && <TrialExpiredModal onClose={dismissExpiredModal} />}
    </div>
  );
};

export default ClientsPage;
