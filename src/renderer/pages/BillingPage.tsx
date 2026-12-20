import React, { useState, useEffect, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useSectionColor } from '../hooks/useSectionColor';
import { useTier } from '../hooks/useTier';
import { useTrialGuard } from '../hooks/useTrialGuard';
import ProFeatureGate from '../components/ProFeatureGate';
import TrialExpiredModal from '../components/TrialExpiredModal';
import {
  DollarSign,
  CreditCard,
  FileText,
  Plus,
  Search,
  Filter,
  TrendingUp,
  CheckCircle,
  AlertCircle,
  Download,
  Eye,
  Trash2,
  Send,
  Undo2,
  Link,
  Unlink,
  Building2,
  Zap,
  ExternalLink,
  BarChart3,
  Users,
  Activity,
  CalendarRange,
  GripVertical,
  Upload,
  ClipboardList,
  ChevronDown,
  ChevronRight,
  CheckSquare,
  Square,
  Loader2,
  Printer,
  FolderOpen,
  Copy,
  RefreshCw,
  RotateCcw,
  Clock,
  ChevronUp,
  Shield,
} from 'lucide-react';
import type {
  Invoice,
  InvoiceItem,
  Payment,
  FeeScheduleEntry,
  Client,
  ContractedEntity,
  InvoiceStatus,
  PaymentMethod,
  AnalyticsData,
  Practice,
  CMS1500UnbilledClient,
  CMS1500Readiness,
} from '../../shared/types';
import { computeClaimReadiness, useClaimSigner } from '../hooks/useClaimReadiness';
import ClaimProblemsDialog, { type ClaimProblemGroup } from '../components/ClaimProblemsDialog';
import InvoiceModal from '../components/InvoiceModal';
import { PrivatePayTag } from '../components/WhoPaysField';
import PaymentModal from '../components/PaymentModal';
import CSVPaymentImportModal from '../components/CSVPaymentImportModal';
import BillingHome, { type HomeTab } from '../components/billing/BillingHome';
import ContractInvoicingTab from '../components/ContractInvoicingTab';
import { openPdf } from '../components/pdf/openPdf';

/** The older full lists, opened from a link and closed with the back link at the top. */
type ListTab = 'invoices' | 'payments' | 'cms1500' | 'analytics' | 'stripe' | 'contracting';
type BillingTab = HomeTab | ListTab;

const HOME_TABS: Array<[HomeTab, string]> = [
  ['dashboard', 'Billing Dashboard'],
  ['insurance', 'Insurance'],
  ['private', 'Private Pay'],
  ['contracts', 'Contracts'],
];
/** Each list's name, and the tab its back link goes to. */
const LIST_TABS: Record<ListTab, { title: string; back: HomeTab }> = {
  invoices: { title: 'All Invoices', back: 'dashboard' },
  payments: { title: 'All Payments', back: 'dashboard' },
  analytics: { title: 'Analytics', back: 'dashboard' },
  cms1500: { title: 'Claim Preview', back: 'insurance' },
  stripe: { title: 'Stripe Payments', back: 'private' },
  contracting: { title: 'Contract Invoicing', back: 'contracts' },
};

const STATUS_COLORS: Record<InvoiceStatus, { bg: string; text: string }> = {
  draft: { bg: 'bg-gray-100', text: 'text-gray-700' },
  sent: { bg: 'bg-blue-100', text: 'text-blue-700' },
  paid: { bg: 'bg-emerald-100', text: 'text-emerald-700' },
  partial: { bg: 'bg-amber-100', text: 'text-amber-700' },
  void: { bg: 'bg-red-100', text: 'text-red-700' },
  overdue: { bg: 'bg-red-100', text: 'text-red-700' },
};

const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  card: 'Card',
  cash: 'Cash',
  check: 'Check',
  stripe: 'Stripe',
  insurance: 'Insurance',
  other: 'Other',
};

export default function BillingPage() {
  const sectionColor = useSectionColor();
  const location = useLocation();
  const navigate = useNavigate();
  const { isPro } = useTier();
  const { guardAction, showExpiredModal, dismissExpiredModal } = useTrialGuard();
  // The tab and what it is filtered to live in the address, so Back returns to the same place.
  const params = React.useMemo(() => new URLSearchParams(location.search), [location.search]);
  const asked = params.get('filter') === 'unpaid' ? 'invoices' : params.get('tab') || 'dashboard';
  const activeTab: BillingTab = asked in LIST_TABS || HOME_TABS.some(([id]) => id === asked) ? (asked as BillingTab) : 'dashboard';
  const listTab = activeTab in LIST_TABS ? LIST_TABS[activeTab as ListTab] : null;
  const setActiveTab = (tab: BillingTab) => navigate(tab === 'dashboard' ? '/billing' : `/billing?tab=${tab}`);
  const go = useCallback((changes: Record<string, string | null>, replace = false) => {
    const next = new URLSearchParams(Object.keys(changes).join() === 'tab' ? '' : location.search);
    for (const [k, v] of Object.entries(changes)) { if (v === null) next.delete(k); else next.set(k, v); }
    const query = next.toString();
    navigate(query ? `/billing?${query}` : '/billing', { replace });
  }, [location.search, navigate]);
  const [toast, setToastState] = useState<{ text: string; bad?: boolean } | null>(null);
  const setToast = useCallback((text: string | null, bad?: boolean) => setToastState(text ? { text, bad } : null), []);
  const [reloadKey, setReloadKey] = useState(0);

  // Data
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [feeSchedule, setFeeSchedule] = useState<FeeScheduleEntry[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [entities, setEntities] = useState<ContractedEntity[]>([]);

  // Stripe settings
  const [stripeKeyMasked, setStripeKeyMasked] = useState<string | null>(null);
  const [stripeKeyInput, setStripeKeyInput] = useState('');
  const [showStripeSetup, setShowStripeSetup] = useState(false);
  const [secureStorageAvailable, setSecureStorageAvailable] = useState(false);

  // Analytics
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsTimeframe, setAnalyticsTimeframe] = useState<string>('6m');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');

  // Loading states
  const [loading, setLoading] = useState(true);

  // Filters
  const [invoiceFilter, setInvoiceFilter] = useState<InvoiceStatus | 'all' | 'unpaid'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [clientFilter, setClientFilter] = useState<number | 'all'>('all');

  // Modals
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  // Set when the payment form is opened from a client's chart ("Record Payment").
  const [paymentClientId, setPaymentClientId] = useState<number | undefined>(undefined);
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<(Invoice & { items: InvoiceItem[] }) | null>(null);

  // Stripe payment link states
  const [generatingPaymentLink, setGeneratingPaymentLink] = useState<number | null>(null);
  const [checkingPaymentStatus, setCheckingPaymentStatus] = useState<number | null>(null);
  const [newlyCreatedInvoice, setNewlyCreatedInvoice] = useState<Invoice | null>(null);
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<Set<number>>(new Set());
  const [batchGenerating, setBatchGenerating] = useState(false);

  // Stripe tab enhanced state
  const [checkingAll, setCheckingAll] = useState(false);
  const [showAllStripePayments, setShowAllStripePayments] = useState(false);
  const [stripeCardCollapsed, setStripeCardCollapsed] = useState(true);

  // CMS-1500 tab state
  const [practice, setPractice] = useState<Practice | null>(null);
  const [unbilledClients, setUnbilledClients] = useState<(CMS1500UnbilledClient & { _fullClient?: any })[]>([]);
  const [cms1500Loading, setCms1500Loading] = useState(false);
  const [selectedClients, setSelectedClients] = useState<Set<number>>(new Set());
  const [expandedClients, setExpandedClients] = useState<Set<number>>(new Set());
  const [shownPrivatePay, setShownPrivatePay] = useState<Set<number>>(new Set());
  const [selectedNotes, setSelectedNotes] = useState<Map<number, Set<number>>>(new Map());
  const [outputMode, setOutputMode] = useState<'combined' | 'separate'>('combined');
  const [cms1500PrintMode, setCms1500PrintMode] = useState<'full' | 'data-only'>('full');
  const [cms1500Generating, setCms1500Generating] = useState(false);
  const [cms1500PendingNoteIds, setCms1500PendingNoteIds] = useState<number[]>([]);
  const [cms1500Preview, setCms1500Preview] = useState<{ pdfs: Array<{ base64Pdf: string; filename: string; clientId: number }>; notesMarked: number[] } | null>(null);
  const [cms1500Saving, setCms1500Saving] = useState(false);
  // Problems found when Preview was pressed (null = dialog closed), and how many she chose to go on with.
  const [claimProblemGroups, setClaimProblemGroups] = useState<ClaimProblemGroup[] | null>(null);
  const [cms1500OverriddenCount, setCms1500OverriddenCount] = useState(0);
  const claimSigner = useClaimSigner();

  // Read URL params to pre-set filters (e.g. from dashboard stat card)
  useEffect(() => {
    if (params.get('filter') === 'unpaid') setInvoiceFilter('unpaid');
    // Chart "Record Payment": open the payment form with that client already chosen.
    const newPayment = params.get('newPayment');
    if (newPayment) {
      setPaymentClientId(Number(newPayment) || undefined);
      setShowPaymentModal(true);
      navigate('/billing?tab=payments', { replace: true }); // so coming back to Billing does not reopen the form
    }
  }, [location.search]);

  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), toast.bad ? 9000 : 4000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  const loadData = useCallback(async () => {
    try {
      const [
        invoicesData,
        paymentsData,
        feeData,
        clientsData,
        entitiesData,
        secureAvailable,
        stripeMasked,
        practiceData,
      ] = await Promise.all([
        window.api.invoices.list(),
        window.api.payments.list(),
        window.api.feeSchedule.list(),
        window.api.clients.list(),
        window.api.contractedEntities.list().catch(() => [] as ContractedEntity[]),
        window.api.secureStorage.isAvailable(),
        window.api.secureStorage.getMasked('stripe_secret_key'),
        window.api.practice.get(),
      ]);

      setInvoices(invoicesData);
      setPayments(paymentsData);
      setFeeSchedule(feeData);
      setClients(clientsData);
      setEntities(entitiesData);
      setSecureStorageAvailable(secureAvailable);
      setStripeKeyMasked(stripeMasked);
      setPractice(practiceData);
    } catch (err) {
      console.error('Failed to load billing data:', err);
      setToast('Failed to load billing data');
    } finally {
      setLoading(false);
      setReloadKey((k) => k + 1);
    }
  }, []);

  /** A change was made on the dashboard or a payer tab: bring the older lists up to date. */
  const refreshLists = useCallback(() => {
    Promise.all([window.api.invoices.list(), window.api.payments.list()])
      .then(([i, p]) => { setInvoices(i); setPayments(p); })
      .catch((err) => console.error('Failed to refresh invoices:', err));
  }, []);

  const getTimeframeFilters = useCallback(() => {
    if (analyticsTimeframe === 'custom' && customStartDate && customEndDate) {
      return { startDate: customStartDate, endDate: customEndDate };
    }
    const presetMap: Record<string, number> = {
      '3m': 3, '6m': 6, '12m': 12, 'ytd': 0, '24m': 24,
    };
    if (analyticsTimeframe === 'ytd') {
      const now = new Date();
      const jan1 = `${now.getFullYear()}-01-01`;
      return { startDate: jan1, endDate: now.toISOString().slice(0, 10) };
    }
    return { monthsBack: presetMap[analyticsTimeframe] || 6 };
  }, [analyticsTimeframe, customStartDate, customEndDate]);

  const loadAnalytics = useCallback(async () => {
    if (!isPro) return;
    setAnalyticsLoading(true);
    try {
      const filters = getTimeframeFilters();
      const data = await window.api.dashboard.getAnalytics(filters);
      setAnalytics(data);
    } catch (err) {
      console.error('Failed to load analytics:', err);
    } finally {
      setAnalyticsLoading(false);
    }
  }, [isPro, getTimeframeFilters]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Listen for background payment status updates
  useEffect(() => {
    const handler = () => loadData();
    window.addEventListener('pocketchart:payments-received', handler);
    return () => window.removeEventListener('pocketchart:payments-received', handler);
  }, [loadData]);

  useEffect(() => {
    if (activeTab === 'analytics' && isPro) {
      loadAnalytics();
    }
  }, [activeTab, isPro, loadAnalytics]);

  const handleSaveStripeKey = async () => {
    if (!stripeKeyInput.trim()) {
      setToast('Please enter a Stripe API key');
      return;
    }
    if (!stripeKeyInput.startsWith('rk_') && !stripeKeyInput.startsWith('sk_')) {
      setToast('Invalid Stripe key format. Key should start with rk_ (restricted) or sk_ (secret)');
      return;
    }
    try {
      await window.api.secureStorage.set('stripe_secret_key', stripeKeyInput.trim());
      const masked = await window.api.secureStorage.getMasked('stripe_secret_key');
      setStripeKeyMasked(masked);
      setStripeKeyInput('');
      setShowStripeSetup(false);
      setToast('Stripe API key saved securely');
    } catch (err) {
      console.error('Failed to save Stripe key:', err);
      setToast('Failed to save Stripe key');
    }
  };

  const handleRemoveStripeKey = async () => {
    try {
      await window.api.secureStorage.delete('stripe_secret_key');
      setStripeKeyMasked(null);
      setToast('Stripe API key removed');
    } catch (err) {
      console.error('Failed to remove Stripe key:', err);
      setToast('Failed to remove Stripe key');
    }
  };

  const handleDeleteInvoice = async (id: number) => {
    if (!confirm('Are you sure you want to delete this invoice?')) return;
    try {
      await window.api.invoices.delete(id);
      setInvoices(invoices.filter((i) => i.id !== id));
      setToast('Invoice deleted');
    } catch (err) {
      console.error('Failed to delete invoice:', err);
      setToast('Failed to delete invoice');
    }
  };

  const handleViewInvoice = async (id: number) => {
    try {
      const full = await window.api.invoices.get(id);
      setEditingInvoice(full);
      setShowInvoiceModal(true);
    } catch (err) {
      console.error('Failed to load invoice:', err);
    }
  };

  const handleMarkAsSent = async (id: number) => {
    try {
      await window.api.invoices.update(id, { status: 'sent' });
      setInvoices(invoices.map((i) => (i.id === id ? { ...i, status: 'sent' as InvoiceStatus } : i)));
      setToast('Invoice marked as sent');
    } catch (err) {
      console.error('Failed to update invoice:', err);
    }
  };

  // ── Stripe payment link handlers ──
  const handleGeneratePaymentLink = async (invoiceId: number) => {
    setGeneratingPaymentLink(invoiceId);
    try {
      const result = await window.api.stripe.createPaymentLink(invoiceId, { markSent: false });
      if (result.url) {
        await window.api.shell.openExternal(result.url);
        setToast(result.existing
          ? 'Payment link opened in browser'
          : 'Payment link created and opened in browser');
        loadData();
      }
    } catch (err: any) {
      setToast(err.message || 'Failed to create payment link');
    } finally {
      setGeneratingPaymentLink(null);
    }
  };

  const handleCopyPaymentLink = async (invoiceId: number) => {
    setGeneratingPaymentLink(invoiceId);
    try {
      const result = await window.api.stripe.createPaymentLink(invoiceId);
      if (result.url) {
        await navigator.clipboard.writeText(result.url);
        setToast(result.existing
          ? 'Payment link copied to clipboard'
          : 'Payment link created and copied to clipboard');
        loadData();
      }
    } catch (err: any) {
      setToast(err.message || 'Failed to create payment link');
    } finally {
      setGeneratingPaymentLink(null);
    }
  };

  const handleCheckPaymentStatus = async (invoiceId: number) => {
    setCheckingPaymentStatus(invoiceId);
    try {
      const result = await window.api.stripe.checkPaymentStatus(invoiceId);
      if (result.status === 'paid') {
        setToast('Payment received! Invoice marked as paid.');
        loadData();
      } else if (result.status === 'pending') {
        setToast('Payment not yet received.');
      } else if (result.status === 'no_payment_link') {
        setToast('No payment link exists for this invoice.');
      }
    } catch (err: any) {
      setToast(err.message || 'Failed to check payment status');
    } finally {
      setCheckingPaymentStatus(null);
    }
  };

  const handleBatchGeneratePaymentLinks = async () => {
    if (selectedInvoiceIds.size === 0) return;
    setBatchGenerating(true);
    let successCount = 0;
    let failCount = 0;
    const links: string[] = [];

    for (const invoiceId of selectedInvoiceIds) {
      try {
        const result = await window.api.stripe.createPaymentLink(invoiceId);
        if (result.url) {
          links.push(result.url);
          successCount++;
        }
      } catch {
        failCount++;
      }
    }

    if (links.length > 0) {
      await navigator.clipboard.writeText(links.join('\n'));
    }

    loadData();
    setSelectedInvoiceIds(new Set());
    setBatchGenerating(false);

    if (failCount > 0) {
      setToast(`Generated ${successCount} links, ${failCount} failed. Links copied to clipboard.`);
    } else {
      setToast(`${successCount} payment link${successCount > 1 ? 's' : ''} generated and copied to clipboard`);
    }
  };

  const handleRefundPayment = async (paymentId: number) => {
    if (!confirm('Are you sure you want to refund this payment? A negative refund entry will be created.')) return;
    try {
      await window.api.payments.refund(paymentId);
      loadData();
      setToast('Payment refunded successfully');
    } catch (err) {
      console.error('Failed to refund payment:', err);
      setToast('Failed to refund payment');
    }
  };

  const handleDeletePayment = async (paymentId: number) => {
    if (!confirm('Are you sure you want to delete this payment? This cannot be undone.')) return;
    try {
      // If payment is matched to an invoice, recalculate invoice status
      const payment = payments.find(p => p.id === paymentId);
      if (payment?.invoice_id) {
        const invoiceId = payment.invoice_id;
        const remainingTotal = payments
          .filter(p => p.invoice_id === invoiceId && p.id !== paymentId)
          .reduce((sum, p) => sum + p.amount, 0);
        const invoice = invoices.find(i => i.id === invoiceId);
        if (invoice) {
          const newStatus = remainingTotal >= invoice.total_amount ? 'paid' : remainingTotal > 0 ? 'partial' : 'sent';
          if (newStatus !== invoice.status) {
            await window.api.invoices.update(invoiceId, { status: newStatus });
          }
        }
      }
      await window.api.payments.delete(paymentId);
      loadData();
      setToast('Payment deleted');
    } catch (err) {
      console.error('Failed to delete payment:', err);
      setToast('Failed to delete payment');
    }
  };

  const handleMatchPaymentToInvoice = async (paymentId: number, invoiceId: number) => {
    try {
      const payment = payments.find(p => p.id === paymentId);
      if (!payment) return;
      await window.api.payments.update(paymentId, { invoice_id: invoiceId, notes: payment.notes });
      const invoicePayments = payments.filter(p => p.invoice_id === invoiceId).reduce((sum, p) => sum + p.amount, 0) + payment.amount;
      const invoice = invoices.find(i => i.id === invoiceId);
      if (invoice) {
        const newStatus = invoicePayments >= invoice.total_amount ? 'paid' : invoicePayments > 0 ? 'partial' : invoice.status;
        if (newStatus !== invoice.status) {
          await window.api.invoices.update(invoiceId, { status: newStatus });
        }
      }
      loadData();
      setToast('Payment matched to invoice');
    } catch (err) {
      console.error('Failed to match payment:', err);
      setToast('Failed to match payment to invoice');
    }
  };

  const handleUnmatchPayment = async (paymentId: number) => {
    try {
      const payment = payments.find(p => p.id === paymentId);
      if (!payment || !payment.invoice_id) return;
      const invoiceId = payment.invoice_id;
      await window.api.payments.update(paymentId, { invoice_id: null, notes: payment.notes });
      // Recalculate invoice status after removing this payment
      const remainingTotal = payments
        .filter(p => p.invoice_id === invoiceId && p.id !== paymentId)
        .reduce((sum, p) => sum + p.amount, 0);
      const invoice = invoices.find(i => i.id === invoiceId);
      if (invoice) {
        const newStatus = remainingTotal >= invoice.total_amount ? 'paid' : remainingTotal > 0 ? 'partial' : 'sent';
        if (newStatus !== invoice.status) {
          await window.api.invoices.update(invoiceId, { status: newStatus });
        }
      }
      loadData();
      setToast('Payment unmatched from invoice');
    } catch (err) {
      console.error('Failed to unmatch payment:', err);
      setToast('Failed to unmatch payment');
    }
  };

  const [draggedPaymentId, setDraggedPaymentId] = useState<number | null>(null);

  const handleDownloadInvoicePdf = async (id: number) => {
    try {
      const { base64Pdf, filename } = await window.api.invoices.generatePdf(id);
      const savedPath = await window.api.invoices.savePdf({ base64Pdf, filename });
      if (savedPath) {
        setToast('Invoice PDF saved');
      }
    } catch (err) {
      console.error('Failed to generate invoice PDF:', err);
      setToast('Failed to generate PDF');
    }
  };

  const getClientName = (clientId: number) => {
    const client = clients.find((c) => c.id === clientId);
    return client ? `${client.first_name} ${client.last_name}` : 'Unknown';
  };

  const getInvoiceName = (inv: Invoice) => {
    if (inv.entity_id) {
      const entity = entities.find((e) => e.id === inv.entity_id);
      return entity ? entity.name : 'Unknown Agency';
    }
    return getClientName(inv.client_id);
  };

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
    }).format(amount);
  };

  const formatMonthLabel = (m: string) => {
    const [y, mo] = m.split('-');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${months[parseInt(mo, 10) - 1]} ${y.slice(2)}`;
  };

  const timeframeLabel = (() => {
    const labels: Record<string, string> = {
      '3m': 'Last 3 Months', '6m': 'Last 6 Months', '12m': 'Last 12 Months',
      'ytd': 'Year to Date', '24m': 'Last 2 Years',
    };
    if (analyticsTimeframe === 'custom' && customStartDate && customEndDate) {
      const fmt = (d: string) => {
        const [y, mo] = d.split('-');
        const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
        return `${months[parseInt(mo,10)-1]} ${y}`;
      };
      return `${fmt(customStartDate)} — ${fmt(customEndDate)}`;
    }
    return labels[analyticsTimeframe] || 'Last 6 Months';
  })();

  const filteredInvoices = invoices.filter((inv) => {
    if (clientFilter !== 'all') {
      const filterVal = clientFilter as number;
      if (filterVal > 0 && inv.client_id !== filterVal) return false;
      if (filterVal < 0 && inv.entity_id !== Math.abs(filterVal)) return false;
    }
    if (invoiceFilter === 'unpaid' && (inv.status === 'paid' || inv.status === 'void')) return false;
    if (invoiceFilter !== 'all' && invoiceFilter !== 'unpaid' && inv.status !== invoiceFilter) return false;
    if (searchTerm) {
      const name = getInvoiceName(inv).toLowerCase();
      return (
        name.includes(searchTerm.toLowerCase()) ||
        inv.invoice_number.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (inv.cpt_summary || '').toLowerCase().includes(searchTerm.toLowerCase())
      );
    }
    return true;
  });

  const filteredPayments = payments.filter((p) => {
    if (clientFilter !== 'all' && p.client_id !== clientFilter) return false;
    if (searchTerm) {
      const name = getClientName(p.client_id).toLowerCase();
      const linkedInv = p.invoice_id ? invoices.find(i => i.id === p.invoice_id) : null;
      return (
        name.includes(searchTerm.toLowerCase()) ||
        (linkedInv?.invoice_number || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (p.payment_method || '').toLowerCase().includes(searchTerm.toLowerCase())
      );
    }
    return true;
  });

  // Tab navigation items
  // ── CMS-1500 Tab Logic ──

  const loadUnbilledClients = useCallback(async () => {
    setCms1500Loading(true);
    try {
      const data = await window.api.cms1500.getUnbilledClients();
      setUnbilledClients(data);
      // Start with nothing selected — user opts in
      setSelectedClients(new Set());
      setSelectedNotes(new Map());
    } catch (err) {
      console.error('Failed to load unbilled clients:', err);
      setToast('Failed to load claim data');
    } finally {
      setCms1500Loading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'cms1500') {
      // Load default print mode from settings
      window.api.settings.get('cms1500_print_mode').then((val) => {
        if (val === 'data-only' || val === 'full') setCms1500PrintMode(val);
      }).catch(console.error);
      if (!cms1500Loading && unbilledClients.length === 0) {
        loadUnbilledClients();
      }
    }
  }, [activeTab]);

  // Compute readiness per client
  const clientReadiness = React.useMemo(() => {
    const map = new Map<number, CMS1500Readiness>();
    for (const uc of unbilledClients) {
      // Check the visits that are ticked; before any is ticked, check them all.
      const picked = selectedNotes.get(uc.id);
      const visits = picked && picked.size > 0 ? uc.unbilledNotes.filter(n => picked.has(n.id)) : uc.unbilledNotes;
      const readiness = computeClaimReadiness(uc._fullClient || uc as any, practice, visits as any, { fees: feeSchedule, signer: claimSigner });
      map.set(uc.id, readiness);
    }
    return map;
  }, [unbilledClients, practice, selectedNotes, feeSchedule, claimSigner]);

  const toggleClientSelection = (clientId: number) => {
    setSelectedClients(prev => {
      const next = new Set(prev);
      if (next.has(clientId)) {
        next.delete(clientId);
      } else {
        next.add(clientId);
      }
      return next;
    });
    // Also toggle all notes for this client
    setSelectedNotes(prev => {
      const next = new Map(prev);
      const uc = unbilledClients.find(c => c.id === clientId);
      if (uc && selectedClients.has(clientId)) {
        // Deselecting — clear all notes
        next.delete(clientId);
      } else if (uc) {
        // Selecting — select all notes
        next.set(clientId, new Set(uc.unbilledNotes.map(n => n.id)));
      }
      return next;
    });
  };

  const toggleNoteSelection = (clientId: number, noteId: number) => {
    setSelectedNotes(prev => {
      const next = new Map(prev);
      const current = new Set(next.get(clientId) || []);
      if (current.has(noteId)) {
        current.delete(noteId);
      } else {
        current.add(noteId);
      }
      next.set(clientId, current);
      // Update client selection based on note selection
      if (current.size === 0) {
        setSelectedClients(p => { const s = new Set(p); s.delete(clientId); return s; });
      } else {
        setSelectedClients(p => { const s = new Set(p); s.add(clientId); return s; });
      }
      return next;
    });
  };

  const toggleExpandClient = (clientId: number) => {
    setExpandedClients(prev => {
      const next = new Set(prev);
      if (next.has(clientId)) next.delete(clientId);
      else next.add(clientId);
      return next;
    });
  };

  const toggleAllClients = () => {
    if (selectedClients.size === unbilledClients.length) {
      // Deselect all
      setSelectedClients(new Set());
      setSelectedNotes(new Map());
    } else {
      // Select all
      const clientSet = new Set<number>();
      const noteMap = new Map<number, Set<number>>();
      for (const c of unbilledClients) {
        clientSet.add(c.id);
        noteMap.set(c.id, new Set(c.unbilledNotes.map(n => n.id)));
      }
      setSelectedClients(clientSet);
      setSelectedNotes(noteMap);
    }
  };

  const totalSelectedNotes = Array.from(selectedNotes.values()).reduce((sum, set) => sum + set.size, 0);

  const handleBulkGenerate = async (anyway = false) => {
    const entries = Array.from(selectedClients).map(clientId => ({
      clientId,
      noteIds: Array.from(selectedNotes.get(clientId) || []),
    })).filter(e => e.noteIds.length > 0);

    if (entries.length === 0) {
      setToast('No notes selected');
      return;
    }

    // The same problems that stop the chart's Claim Pre-Flight Check stop a batch here.
    const groups: ClaimProblemGroup[] = [];
    for (const entry of entries) {
      const problems = (clientReadiness.get(entry.clientId)?.checks || []).filter(c => c.status === 'fail');
      const uc = unbilledClients.find(c => c.id === entry.clientId);
      if (problems.length > 0) groups.push({ clientId: entry.clientId, clientName: uc ? `${uc.last_name}, ${uc.first_name}` : 'Client', problems });
    }
    if (groups.length > 0 && !anyway) {
      setClaimProblemGroups(groups);
      return;
    }
    setClaimProblemGroups(null);
    setCms1500OverriddenCount(groups.reduce((sum, g) => sum + g.problems.length, 0));

    setCms1500Generating(true);
    try {

      const result = await window.api.cms1500.generateBulk({ entries, outputMode, printMode: cms1500PrintMode });

      if (result.pdfs.length === 0) {
        setToast('No claim forms generated — check client data');
        return;
      }

      // Show preview modal instead of saving directly
      setCms1500Preview(result);
    } catch (err: any) {
      console.error('Claim form generation failed:', err);
      setToast(err.message || 'Failed to generate claim forms');
    } finally {
      setCms1500Generating(false);
    }
  };

  const handlePreviewOpen = async () => {
    if (!cms1500Preview || cms1500Preview.pdfs.length === 0) return;
    try {
      // Show the first (or combined) PDF in the built-in viewer
      const first = cms1500Preview.pdfs[0];
      openPdf({ base64: first.base64Pdf, name: first.filename || 'CMS-1500.pdf' });
    } catch (err: any) {
      setToast(err.message || 'Failed to open preview');
    }
  };

  const handlePreviewSave = async () => {
    if (!cms1500Preview) return;
    setCms1500Saving(true);
    try {
      if (outputMode === 'combined') {
        const savedPath = await window.api.cms1500.save(cms1500Preview.pdfs[0]);
        if (savedPath) {
          await window.api.cms1500.markBilled(cms1500Preview.notesMarked);
          setToast('Claim form saved successfully');
          setCms1500Preview(null);
          loadUnbilledClients();
        }
      } else {
        const folder = await window.api.cms1500.saveBulk({ pdfs: cms1500Preview.pdfs });
        if (folder) {
          await window.api.cms1500.markBilled(cms1500Preview.notesMarked);
          setToast(`${cms1500Preview.pdfs.length} claim form(s) saved to folder`);
          setCms1500Preview(null);
          loadUnbilledClients();
        }
      }
    } catch (err: any) {
      setToast(err.message || 'Failed to save claim forms');
    } finally {
      setCms1500Saving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-[var(--color-text-secondary)]">Loading billing data...</div>
      </div>
    );
  }

  return (
    <div className="p-6">
      {/* Toast */}
      {toast && (
        <div
          role={toast.bad ? 'alert' : 'status'}
          className={`fixed top-4 right-4 z-50 flex items-start gap-2 text-white px-4 py-3 rounded-lg shadow-lg max-w-md animate-fade-in ${toast.bad ? 'bg-red-700' : 'bg-emerald-700'}`}
        >
          {toast.bad ? <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" /> : <CheckCircle className="w-4 h-4 mt-0.5 shrink-0" />}
          <span className="text-sm font-medium">{toast.text}</span>
          {toast.bad && <button type="button" className="text-sm underline shrink-0" onClick={() => setToast(null)}>Close</button>}
        </div>
      )}

      <div className="bv">
        {listTab ? (
          <div className="bv-listhead">
            <button type="button" className="bv-lnk" onClick={() => setActiveTab(listTab.back)}>
              &larr; Back to {HOME_TABS.find(([id]) => id === listTab.back)![1]}
            </button>
            <h1 className="page-title">{listTab.title}</h1>
          </div>
        ) : (
          <>
            <h1 className="page-title" style={{ marginBottom: 12 }}>Billing</h1>
            <nav className="bv-tabs" aria-label="Billing">
              {HOME_TABS.map(([id, label]) => (
                <button key={id} type="button" className={activeTab === id ? 'on' : ''} aria-current={activeTab === id ? 'page' : undefined} onClick={() => setActiveTab(id)}>{label}</button>
              ))}
            </nav>
            <BillingHome
              tab={activeTab as HomeTab}
              params={params}
              go={go}
              practice={practice}
              fees={feeSchedule}
              stripeConnected={!!stripeKeyMasked}
              reloadKey={reloadKey}
              guard={guardAction}
              onToast={setToast}
              onChanged={refreshLists}
              onOpenInvoice={handleViewInvoice}
            />
          </>
        )}
      </div>

      {/* Search, for the two long lists */}
      {(activeTab === 'invoices' || activeTab === 'payments') && (
        <div className="flex items-center gap-3 mb-4">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-text-secondary)]" />
            <input
              type="text"
              placeholder="Search by client or invoice number..."
              className="input pl-10 w-full"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
          <div className="relative">
            <Filter className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-text-secondary)]" />
            <select
              className="select pl-9"
              value={clientFilter}
              onChange={(e) => setClientFilter(e.target.value === 'all' ? 'all' : parseInt(e.target.value, 10))}
            >
              <option value="all">All Clients & Agencies</option>
              <optgroup label="Clients">
                {clients.map((c) => (
                  <option key={`c-${c.id}`} value={c.id}>{c.first_name} {c.last_name}</option>
                ))}
              </optgroup>
              {entities.length > 0 && (
                <optgroup label="Agencies">
                  {entities.map((e) => (
                    <option key={`e-${e.id}`} value={-e.id}>{e.name}</option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
        </div>
      )}

      {/* Contract Invoicing Tab */}
      {activeTab === 'contracting' && (
        isPro ? <ContractInvoicingTab /> : (
          <ProFeatureGate feature="Contract Invoicing">
            <ContractInvoicingTab />
          </ProFeatureGate>
        )
      )}

      {/* Invoices Tab */}
      {activeTab === 'invoices' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 flex-1">
              <select
                className="select"
                value={invoiceFilter}
                onChange={(e) => setInvoiceFilter(e.target.value as InvoiceStatus | 'all' | 'unpaid')}
              >
                <option value="all">All Status</option>
                <option value="unpaid">Unpaid</option>
                <option value="draft">Draft</option>
                <option value="sent">Sent</option>
                <option value="paid">Paid</option>
                <option value="partial">Partial</option>
                <option value="overdue">Overdue</option>
                <option value="void">Void</option>
              </select>
            </div>
            <button
              className="btn-primary gap-2"
              onClick={() => {
                if (!guardAction()) return;
                setEditingInvoice(null);
                setShowInvoiceModal(true);
              }}
            >
              <Plus className="w-4 h-4" />
              New Invoice
            </button>
          </div>

          {/* Post-invoice payment link prompt banner */}
          {newlyCreatedInvoice && stripeKeyMasked && (
            <div className="card p-4 border-green-200 bg-green-50 flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-green-800">
                  Invoice {newlyCreatedInvoice.invoice_number} created &mdash; {formatCurrency(newlyCreatedInvoice.total_amount)}
                </p>
                <p className="text-xs text-green-600">Send a payment link to collect now?</p>
              </div>
              <div className="flex gap-2">
                <button
                  className="btn-primary btn-sm gap-1"
                  onClick={async () => {
                    await handleGeneratePaymentLink(newlyCreatedInvoice.id);
                    setNewlyCreatedInvoice(null);
                  }}
                  disabled={generatingPaymentLink === newlyCreatedInvoice.id}
                >
                  {generatingPaymentLink === newlyCreatedInvoice.id ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <CreditCard size={14} />
                  )}
                  Generate & Copy Link
                </button>
                <button
                  className="btn-ghost btn-sm"
                  onClick={() => setNewlyCreatedInvoice(null)}
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* Batch action bar */}
          {stripeKeyMasked && selectedInvoiceIds.size > 0 && (
            <div className="card p-3 flex items-center justify-between bg-blue-50 border-blue-200">
              <span className="text-sm font-medium text-blue-800">
                {selectedInvoiceIds.size} invoice{selectedInvoiceIds.size > 1 ? 's' : ''} selected
              </span>
              <div className="flex gap-2">
                <button
                  className="btn-primary btn-sm gap-1"
                  onClick={handleBatchGeneratePaymentLinks}
                  disabled={batchGenerating}
                >
                  {batchGenerating ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <ExternalLink size={14} />
                  )}
                  Generate & Copy {selectedInvoiceIds.size > 1 ? 'Links' : 'Link'}
                </button>
                <button
                  className="btn-ghost btn-sm"
                  onClick={() => setSelectedInvoiceIds(new Set())}
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          <div className="card overflow-hidden">
            <table className="w-full">
              <thead>
                <tr className="border-b border-[var(--color-border)] bg-gray-50">
                  {stripeKeyMasked && (
                    <th className="w-10 px-4 py-3">
                      <input
                        type="checkbox"
                        className="rounded"
                        checked={
                          filteredInvoices.filter(i => i.status !== 'paid' && i.status !== 'void').length > 0 &&
                          filteredInvoices.filter(i => i.status !== 'paid' && i.status !== 'void').every(i => selectedInvoiceIds.has(i.id))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            const unpaid = filteredInvoices.filter(i => i.status !== 'paid' && i.status !== 'void');
                            setSelectedInvoiceIds(new Set(unpaid.map(i => i.id)));
                          } else {
                            setSelectedInvoiceIds(new Set());
                          }
                        }}
                      />
                    </th>
                  )}
                  <th className="text-left text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider px-4 py-3">Invoice</th>
                  <th className="text-left text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider px-4 py-3">Client / Agency</th>
                  <th className="text-left text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider px-4 py-3">CPTs</th>
                  <th className="text-left text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider px-4 py-3">Date</th>
                  <th className="text-left text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider px-4 py-3">Amount</th>
                  <th className="text-left text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider px-4 py-3">Status</th>
                  <th className="text-right text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {filteredInvoices.map((invoice) => (
                  <tr key={invoice.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => handleViewInvoice(invoice.id)}>
                    {stripeKeyMasked && (
                      <td className="w-10 px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        {invoice.status !== 'paid' && invoice.status !== 'void' && (
                          <input
                            type="checkbox"
                            className="rounded"
                            checked={selectedInvoiceIds.has(invoice.id)}
                            onChange={(e) => {
                              const next = new Set(selectedInvoiceIds);
                              if (e.target.checked) next.add(invoice.id);
                              else next.delete(invoice.id);
                              setSelectedInvoiceIds(next);
                            }}
                          />
                        )}
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <span className="font-medium text-[var(--color-text)]">{invoice.invoice_number}</span>
                    </td>
                    <td className="px-4 py-3 text-[var(--color-text)]">
                      <div className="flex items-center gap-1.5">
                        {getInvoiceName(invoice)}
                        {invoice.entity_id && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-purple-100 text-purple-600">
                            <Building2 className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--color-text-secondary)] font-mono">{invoice.cpt_summary || ''}</td>
                    <td className="px-4 py-3 text-[var(--color-text-secondary)]">{invoice.invoice_date}</td>
                    <td className="px-4 py-3 font-medium text-[var(--color-text)]">{formatCurrency(invoice.total_amount)}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_COLORS[invoice.status].bg} ${STATUS_COLORS[invoice.status].text}`}>
                        {invoice.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-2">
                        {/* Payment link actions — matches Client Detail pattern */}
                        {stripeKeyMasked && invoice.status !== 'paid' && invoice.status !== 'void' && (
                          <>
                            <button
                              className="p-1.5 rounded hover:bg-green-50 text-green-600"
                              title={invoice.stripe_payment_link_url ? 'Open payment link' : 'Generate payment link'}
                              onClick={() => handleGeneratePaymentLink(invoice.id)}
                              disabled={generatingPaymentLink === invoice.id}
                            >
                              {generatingPaymentLink === invoice.id ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <ExternalLink className="w-4 h-4" />
                              )}
                            </button>
                            {invoice.stripe_payment_link_url && (
                              <button
                                className="p-1.5 rounded hover:bg-gray-100 text-[var(--color-text-secondary)]"
                                title="Copy payment link"
                                onClick={() => {
                                  navigator.clipboard.writeText(invoice.stripe_payment_link_url);
                                  setToast('Payment link copied');
                                }}
                              >
                                <Copy className="w-4 h-4" />
                              </button>
                            )}
                            {invoice.stripe_payment_link_url && (
                              <button
                                className="p-1.5 rounded hover:bg-blue-50 text-blue-500"
                                title="Check payment status"
                                onClick={() => handleCheckPaymentStatus(invoice.id)}
                                disabled={checkingPaymentStatus === invoice.id}
                              >
                                {checkingPaymentStatus === invoice.id ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <RefreshCw className="w-4 h-4" />
                                )}
                              </button>
                            )}
                          </>
                        )}
                        <button className="p-1.5 rounded hover:bg-gray-100 text-[var(--color-text-secondary)]" title="View/Edit" onClick={() => handleViewInvoice(invoice.id)}>
                          <Eye className="w-4 h-4" />
                        </button>
                        <button className="p-1.5 rounded hover:bg-gray-100 text-[var(--color-text-secondary)]" title="Download PDF" onClick={() => handleDownloadInvoicePdf(invoice.id)}>
                          <Download className="w-4 h-4" />
                        </button>
                        {invoice.status === 'draft' && (
                          <button className="p-1.5 rounded hover:bg-blue-50 text-blue-500" title="Mark as Sent" onClick={() => handleMarkAsSent(invoice.id)}>
                            <Send className="w-4 h-4" />
                          </button>
                        )}
                        <button className="p-1.5 rounded hover:bg-red-50 text-red-500" title="Delete" onClick={() => handleDeleteInvoice(invoice.id)}>
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredInvoices.length === 0 && (
                  <tr>
                    <td colSpan={stripeKeyMasked ? 8 : 7} className="px-4 py-12 text-center text-[var(--color-text-secondary)]">
                      {searchTerm ? `No invoices matching "${searchTerm}"` : 'No invoices found'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Payments Tab */}
      {activeTab === 'payments' && (
        <div className="space-y-4">
          <div className="flex items-center justify-end gap-4">
            <button className="btn-ghost gap-2 text-sm" onClick={() => setShowCsvImport(true)}>
              <Upload className="w-4 h-4" />
              Import CSV
            </button>
            <button className="btn-primary gap-2" onClick={() => setShowPaymentModal(true)}>
              <Plus className="w-4 h-4" />
              Record Payment
            </button>
          </div>

          <div className="card overflow-hidden">
            <table className="w-full">
              <thead>
                <tr className="border-b border-[var(--color-border)] bg-gray-50">
                  <th className="text-left text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider px-4 py-3">Date</th>
                  <th className="text-left text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider px-4 py-3">Client</th>
                  <th className="text-left text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider px-4 py-3">Method</th>
                  <th className="text-left text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider px-4 py-3">Invoice</th>
                  <th className="text-right text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider px-4 py-3">Amount</th>
                  <th className="text-right text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {filteredPayments.map((payment) => {
                  const linkedInvoice = payment.invoice_id ? invoices.find(i => i.id === payment.invoice_id) : null;
                  const isRefund = payment.amount < 0;
                  return (
                    <tr
                      key={payment.id}
                      className={`hover:bg-gray-50 ${!payment.invoice_id && payment.amount > 0 ? 'cursor-grab active:cursor-grabbing' : ''} ${draggedPaymentId === payment.id ? 'opacity-50 bg-blue-50' : ''}`}
                      draggable={!payment.invoice_id && payment.amount > 0}
                      onDragStart={(e) => {
                        if (!payment.invoice_id && payment.amount > 0) {
                          e.dataTransfer.setData('text/plain', payment.id.toString());
                          setDraggedPaymentId(payment.id);
                        }
                      }}
                      onDragEnd={() => setDraggedPaymentId(null)}
                    >
                      <td className="px-4 py-3 text-[var(--color-text)]">
                        <div className="flex items-center gap-1.5">
                          {!payment.invoice_id && payment.amount > 0 && (
                            <GripVertical className="w-3.5 h-3.5 text-gray-300 flex-shrink-0" />
                          )}
                          {payment.payment_date}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[var(--color-text)]">{getClientName(payment.client_id)}</td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center gap-1.5 text-[var(--color-text-secondary)]">
                          {(payment.payment_method === 'card' || payment.payment_method === 'stripe') && <CreditCard className="w-4 h-4" />}
                          {PAYMENT_METHOD_LABELS[payment.payment_method]}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {linkedInvoice ? (
                          <span className="inline-flex items-center gap-1.5">
                            <span className="text-[var(--color-primary)] hover:underline cursor-pointer text-sm" onClick={() => handleViewInvoice(linkedInvoice.id)}>
                              {linkedInvoice.invoice_number}
                            </span>
                            <button
                              className="p-0.5 rounded hover:bg-amber-50 text-gray-300 hover:text-amber-600 transition-colors"
                              title="Unmatch payment from invoice"
                              onClick={(e) => { e.stopPropagation(); handleUnmatchPayment(payment.id); }}
                            >
                              <Unlink className="w-3.5 h-3.5" />
                            </button>
                          </span>
                        ) : isRefund ? (
                          <span className="text-xs text-red-500 italic">Refund</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs text-amber-600 font-medium">
                            <AlertCircle className="w-3 h-3" />
                            Unmatched
                          </span>
                        )}
                      </td>
                      <td className={`px-4 py-3 text-right font-medium ${isRefund ? 'text-red-600' : 'text-emerald-600'}`}>
                        {isRefund ? '' : '+'}{formatCurrency(payment.amount)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {payment.amount > 0 && !isRefund && (
                            <button
                              className="p-1.5 rounded hover:bg-red-50 text-[var(--color-text-secondary)] hover:text-red-500"
                              title="Refund payment"
                              onClick={(e) => { e.stopPropagation(); handleRefundPayment(payment.id); }}
                            >
                              <Undo2 className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            className="p-1.5 rounded hover:bg-red-50 text-[var(--color-text-secondary)] hover:text-red-500"
                            title="Delete payment"
                            onClick={(e) => { e.stopPropagation(); handleDeletePayment(payment.id); }}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredPayments.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center text-[var(--color-text-secondary)]">
                      {searchTerm ? `No payments matching "${searchTerm}"` : clientFilter !== 'all' ? 'No payments for this client' : 'No payments recorded yet'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Outstanding Invoices - Drop Targets for Payment Matching */}
          {(() => {
            const hasUnmatched = filteredPayments.some(p => !p.invoice_id && p.amount > 0);
            const outstandingInvoices = invoices.filter(inv => inv.status !== 'paid' && inv.status !== 'void');
            if (!hasUnmatched || outstandingInvoices.length === 0) return null;
            return (
              <div className="mt-4">
                <div className="flex items-center gap-2 mb-3">
                  <Link className="w-4 h-4 text-[var(--color-primary)]" />
                  <h4 className="text-sm font-semibold text-[var(--color-text)]">
                    Outstanding Invoices
                  </h4>
                  <span className="text-xs text-[var(--color-text-secondary)]">
                    {draggedPaymentId ? '— drop payment here to match' : '— drag an unmatched payment here'}
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {outstandingInvoices.map(invoice => (
                    <div
                      key={invoice.id}
                      className={`card p-4 border-2 transition-all ${
                        draggedPaymentId
                          ? 'border-dashed border-[var(--color-primary)] bg-[var(--color-primary)]/5 shadow-md scale-[1.01]'
                          : 'border-solid border-gray-200 hover:border-gray-300'
                      }`}
                      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'link'; }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const paymentId = parseInt(e.dataTransfer.getData('text/plain'), 10);
                        if (!isNaN(paymentId)) {
                          handleMatchPaymentToInvoice(paymentId, invoice.id);
                        }
                        setDraggedPaymentId(null);
                      }}
                    >
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-medium text-[var(--color-text)]">{invoice.invoice_number}</p>
                        <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_COLORS[invoice.status].bg} ${STATUS_COLORS[invoice.status].text}`}>
                          {invoice.status}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--color-text-secondary)] mt-1">{getInvoiceName(invoice)}</p>
                      <p className="text-sm font-bold text-[var(--color-text)] mt-1">{formatCurrency(invoice.total_amount)}</p>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Claim Preview Tab (CMS-1500 format) */}
      {activeTab === 'cms1500' && (
        <div className="space-y-4">
          {/* Header controls */}
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                className="btn-ghost btn-sm gap-1.5"
                onClick={toggleAllClients}
              >
                {selectedClients.size === unbilledClients.length && unbilledClients.length > 0 ? (
                  <CheckSquare size={14} className="text-emerald-500" />
                ) : (
                  <Square size={14} />
                )}
                {selectedClients.size === unbilledClients.length && unbilledClients.length > 0 ? 'Deselect All' : 'Select All'}
              </button>
              <span className="text-sm text-[var(--color-text-secondary)]">
                {totalSelectedNotes} note{totalSelectedNotes !== 1 ? 's' : ''} across {selectedClients.size} client{selectedClients.size !== 1 ? 's' : ''}
              </span>
            </div>
            <div className="flex items-center gap-3">
              {/* Which paper the claim is printed on */}
              <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-0.5" title="Which paper you will print on">
                <button
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    cms1500PrintMode === 'full'
                      ? 'bg-white text-[var(--color-primary)] shadow-sm'
                      : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
                  }`}
                  onClick={() => setCms1500PrintMode('full')}
                  title="Draws the form as well as your data. For your records. Medicare does not accept it."
                >
                  Plain Paper
                </button>
                <button
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    cms1500PrintMode === 'data-only'
                      ? 'bg-white text-[var(--color-primary)] shadow-sm'
                      : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
                  }`}
                  onClick={() => setCms1500PrintMode('data-only')}
                  title="Prints only your data, to go onto a red CMS-1500 form. Use this for Medicare."
                >
                  Red Form
                </button>
              </div>
              {/* Output mode toggle */}
              <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-0.5">
                <button
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    outputMode === 'combined'
                      ? 'bg-white text-[var(--color-primary)] shadow-sm'
                      : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
                  }`}
                  onClick={() => setOutputMode('combined')}
                >
                  <Printer size={12} className="inline mr-1" /> Combined PDF
                </button>
                <button
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    outputMode === 'separate'
                      ? 'bg-white text-[var(--color-primary)] shadow-sm'
                      : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
                  }`}
                  onClick={() => setOutputMode('separate')}
                >
                  <FolderOpen size={12} className="inline mr-1" /> Separate PDFs
                </button>
              </div>
              <button
                className="btn-primary btn-sm gap-1.5"
                disabled={cms1500Generating || totalSelectedNotes === 0}
                onClick={() => handleBulkGenerate()}
              >
                {cms1500Generating ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <ClipboardList size={14} />
                )}
                Preview{totalSelectedNotes > 0 ? ` (${totalSelectedNotes})` : ''}
              </button>
            </div>
          </div>

          {/* Client list */}
          {cms1500Loading ? (
            <div className="flex items-center justify-center h-48">
              <div className="text-[var(--color-text-secondary)]">Loading unbilled notes...</div>
            </div>
          ) : unbilledClients.length === 0 ? (
            <div className="card p-12 text-center">
              <ClipboardList size={48} className="mx-auto text-gray-300 mb-4" />
              <h3 className="text-lg font-semibold text-[var(--color-text)] mb-2">No Unbilled Notes</h3>
              <p className="text-[var(--color-text-secondary)] text-sm max-w-md mx-auto">
                All signed notes have been included in claim forms. New signed notes will appear here automatically.
              </p>
            </div>
          ) : (
            <div className="card overflow-hidden">
              {/* Table header */}
              <div className="grid grid-cols-[40px_1fr_200px_100px_80px_80px_40px] gap-2 px-4 py-2 bg-gray-50 border-b text-xs font-medium text-[var(--color-text-secondary)] uppercase tracking-wide">
                <div></div>
                <div>Client</div>
                <div>Insurance</div>
                <div>Diagnosis</div>
                <div className="text-center">Notes</div>
                <div className="text-center">Ready</div>
                <div></div>
              </div>

              {unbilledClients.map((uc) => {
                const isSelected = selectedClients.has(uc.id);
                const isExpanded = expandedClients.has(uc.id);
                const readiness = clientReadiness.get(uc.id);
                const clientNoteIds = selectedNotes.get(uc.id);
                const selectedCount = clientNoteIds?.size || 0;

                return (
                  <div key={uc.id} className="border-b last:border-b-0">
                    {/* Client row */}
                    <div
                      className={`grid grid-cols-[40px_1fr_200px_100px_80px_80px_40px] gap-2 px-4 py-3 items-center hover:bg-gray-50 transition-colors cursor-pointer ${
                        isSelected ? 'bg-emerald-50/40' : ''
                      }`}
                      onClick={() => toggleExpandClient(uc.id)}
                    >
                      <div onClick={(e) => { e.stopPropagation(); toggleClientSelection(uc.id); }}>
                        {isSelected ? (
                          <CheckSquare size={18} className="text-emerald-500 cursor-pointer" />
                        ) : (
                          <Square size={18} className="text-gray-400 cursor-pointer" />
                        )}
                      </div>
                      <div className="font-medium text-[var(--color-text)]">
                        {uc.last_name}, {uc.first_name}
                      </div>
                      <div className="text-sm text-[var(--color-text-secondary)] truncate">
                        {uc.insurance_payer || <span className="text-red-400 italic">No payer</span>}
                      </div>
                      <div className="text-xs font-mono text-[var(--color-text-secondary)]">
                        {uc.primary_dx_code || <span className="text-red-400">—</span>}
                      </div>
                      <div className="text-center">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${
                          selectedCount === uc.unbilledNoteCount && selectedCount > 0
                            ? 'bg-emerald-100 text-emerald-700'
                            : selectedCount > 0
                            ? 'bg-amber-100 text-amber-700'
                            : 'bg-gray-100 text-gray-600'
                        }`}>
                          {selectedCount}/{uc.unbilledNoteCount}
                        </span>
                      </div>
                      <div className="text-center">
                        {readiness?.ready ? (
                          <span className="inline-flex items-center gap-1 text-xs text-emerald-600">
                            <span className="w-2 h-2 rounded-full bg-emerald-400" /> Ready
                          </span>
                        ) : readiness && readiness.failCount > 0 ? (
                          <span className="inline-flex items-center gap-1 text-xs text-red-500">
                            <span className="w-2 h-2 rounded-full bg-red-400" /> {readiness.failCount} req
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs text-amber-500">
                            <span className="w-2 h-2 rounded-full bg-amber-400" /> Warn
                          </span>
                        )}
                      </div>
                      <div className="text-center">
                        {isExpanded ? (
                          <ChevronDown size={16} className="text-gray-400" />
                        ) : (
                          <ChevronRight size={16} className="text-gray-400" />
                        )}
                      </div>
                    </div>

                    {/* Expanded notes */}
                    {isExpanded && (
                      <div className="bg-gray-50/50 border-t px-4 py-2">
                        {/* Readiness warnings */}
                        {readiness && !readiness.ready && (
                          <div className="mb-2 p-2 rounded bg-red-50 border border-red-200 text-xs text-red-600" data-testid="claim-problems">
                            <span className="font-medium">Fix before sending:</span>
                            <ul className="mt-1 space-y-0.5">
                              {readiness.checks.filter(c => c.status === 'fail').map(c => (
                                <li key={c.field}>{c.label}{c.message ? `: ${c.message}` : ''}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {/* Note rows */}
                        <div className="space-y-1">
                          {uc.unbilledNotes.map((note: any) => {
                            const noteSelected = clientNoteIds?.has(note.id) || false;
                            // Parse CPT display
                            let cptDisplay = note.cpt_code || '';
                            try {
                              const arr = JSON.parse(note.cpt_codes || '[]');
                              if (arr.length > 0) cptDisplay = arr.map((c: any) => c.code || c).join(', ');
                            } catch {}

                            return (
                              <div
                                key={note.id}
                                className={`flex items-center gap-3 px-3 py-2 rounded-md text-sm transition-colors cursor-pointer ${
                                  noteSelected ? 'bg-white shadow-sm' : 'hover:bg-white/60'
                                }`}
                                onClick={() => toggleNoteSelection(uc.id, note.id)}
                              >
                                {noteSelected ? (
                                  <CheckSquare size={14} className="text-emerald-500 shrink-0" />
                                ) : (
                                  <Square size={14} className="text-gray-400 shrink-0" />
                                )}
                                <span className="text-[var(--color-text-secondary)] w-24 shrink-0">
                                  {note.date_of_service}
                                </span>
                                <span className="font-mono text-xs text-[var(--color-text-secondary)] w-24 shrink-0">
                                  {cptDisplay || '—'}
                                </span>
                                <span className="text-[var(--color-text)]">
                                  {note.charge_amount != null ? `$${Number(note.charge_amount).toFixed(2)}` : '—'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                        {/* Private-pay visits on the same days: shown for reference, never offered for the claim */}
                        {(uc.privatePayNotes?.length || 0) > 0 && (() => {
                          const held = uc.privatePayNotes || [];
                          const shown = shownPrivatePay.has(uc.id);
                          return (
                            <div className="mt-2 pt-2 border-t border-dashed border-[var(--color-border)]" data-testid="held-back">
                              <div className="flex items-center gap-2 px-3 text-xs text-[var(--color-text-secondary)]">
                                <PrivatePayTag />
                                <span>
                                  {held.length} private-pay visit{held.length !== 1 ? 's are' : ' is'} not offered here
                                </span>
                                <button
                                  type="button"
                                  className="font-medium text-indigo-700 hover:underline"
                                  onClick={() => setShownPrivatePay((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(uc.id)) next.delete(uc.id); else next.add(uc.id);
                                    return next;
                                  })}
                                >
                                  {shown ? 'Hide' : 'Show'}
                                </button>
                              </div>
                              {shown && held.map((note: any) => {
                                let cptDisplay = note.cpt_code || '';
                                try {
                                  const arr = JSON.parse(note.cpt_codes || '[]');
                                  if (arr.length > 0) cptDisplay = arr.map((c: any) => c.code || c).join(', ');
                                } catch {}
                                return (
                                  <div key={note.id} className="flex items-center gap-3 px-3 py-1.5 text-sm text-[var(--color-text-tertiary)]">
                                    <span className="w-[14px] shrink-0" />
                                    <span className="w-24 shrink-0">{note.date_of_service}</span>
                                    <span className="font-mono text-xs w-24 shrink-0">{cptDisplay || '—'}</span>
                                    <span>{note.charge_amount != null ? `$${Number(note.charge_amount).toFixed(2)}` : '—'}</span>
                                    <span className="text-xs">
                                      {note.abn_on_file ? `ABN on file${note.abn_date ? ` ${note.abn_date}` : ''}` : 'No ABN on file'}
                                      {' · goes on '}{uc.first_name}'s invoice
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Analytics Tab (Pro) */}
      {activeTab === 'analytics' && (
        <ProFeatureGate feature="caseload_dashboard" lockedMessage="Activate PocketChart to unlock revenue analytics, client growth tracking, and practice insights.">
          <div className="space-y-6">
            {/* Timeframe Selector */}
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-1.5 text-[var(--color-text-secondary)]">
                <CalendarRange className="w-4 h-4" />
                <span className="text-xs font-medium">Timeframe:</span>
              </div>
              <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-0.5">
                {[
                  { value: '3m', label: '3M' },
                  { value: '6m', label: '6M' },
                  { value: '12m', label: '1Y' },
                  { value: 'ytd', label: 'YTD' },
                  { value: '24m', label: '2Y' },
                  { value: 'custom', label: 'Custom' },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    onClick={() => setAnalyticsTimeframe(opt.value)}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                      analyticsTimeframe === opt.value
                        ? 'bg-white text-[var(--color-primary)] shadow-sm'
                        : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {analyticsTimeframe === 'custom' && (
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    className="input text-xs py-1.5 px-2 w-36"
                    value={customStartDate}
                    onChange={(e) => setCustomStartDate(e.target.value)}
                  />
                  <span className="text-xs text-[var(--color-text-secondary)]">to</span>
                  <input
                    type="date"
                    className="input text-xs py-1.5 px-2 w-36"
                    value={customEndDate}
                    onChange={(e) => setCustomEndDate(e.target.value)}
                  />
                </div>
              )}
            </div>

            {analyticsLoading ? (
              <div className="flex items-center justify-center h-48">
                <div className="text-[var(--color-text-secondary)]">Loading analytics...</div>
              </div>
            ) : analytics ? (
              <>
                {/* Stat Cards */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div
                    className="card p-5 cursor-pointer hover:shadow-md transition-all"
                    onClick={() => { setActiveTab('invoices'); setInvoiceFilter('unpaid'); }}
                  >
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-sm text-[var(--color-text-secondary)]">Outstanding</span>
                      <AlertCircle className="w-5 h-5 text-blue-600" />
                    </div>
                    <p className="text-2xl font-bold text-[var(--color-text)]">{formatCurrency(analytics.stats.outstanding)}</p>
                    <p className="text-xs text-[var(--color-text-secondary)] mt-1">Unpaid invoices</p>
                  </div>
                  <div
                    className="card p-5 cursor-pointer hover:shadow-md transition-all"
                    onClick={() => setActiveTab('payments')}
                  >
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-sm text-[var(--color-text-secondary)]">Paid This Month</span>
                      <TrendingUp className="w-5 h-5 text-emerald-600" />
                    </div>
                    <p className="text-2xl font-bold text-emerald-600">{formatCurrency(analytics.stats.paidThisMonth)}</p>
                    <p className="text-xs text-[var(--color-text-secondary)] mt-1">Collections this month</p>
                  </div>
                  <div className="card p-5">
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-sm text-[var(--color-text-secondary)]">Collection Rate</span>
                      <Activity className="w-5 h-5 text-teal-600" />
                    </div>
                    <p className="text-2xl font-bold text-[var(--color-text)]">{analytics.collectionRate}%</p>
                    <p className="text-xs text-[var(--color-text-secondary)] mt-1">{timeframeLabel}</p>
                  </div>
                  <div className="card p-5">
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-sm text-[var(--color-text-secondary)]">Avg Revenue / Session</span>
                      <DollarSign className="w-5 h-5 text-violet-600" />
                    </div>
                    <p className="text-2xl font-bold text-[var(--color-text)]">{formatCurrency(analytics.avgRevenuePerSession)}</p>
                    <p className="text-xs text-[var(--color-text-secondary)] mt-1">Per signed note · {timeframeLabel}</p>
                  </div>
                </div>

                {/* Revenue Chart */}
                <div className="card p-6">
                  <h3 className="font-semibold text-[var(--color-text)] mb-4 flex items-center gap-2">
                    <TrendingUp className="w-5 h-5 text-teal-500" />
                    Revenue — {timeframeLabel}
                  </h3>
                  <div className="space-y-3">
                    {analytics.revenueByMonth.map((m) => {
                      const maxVal = Math.max(...analytics.revenueByMonth.map(r => Math.max(r.invoiced, r.collected)), 1);
                      return (
                        <div key={m.month} className="flex items-center gap-3">
                          <span className="text-xs text-[var(--color-text-secondary)] w-16 text-right">{formatMonthLabel(m.month)}</span>
                          <div className="flex-1 space-y-1">
                            <div className="flex items-center gap-2">
                              <div className="h-4 rounded bg-blue-200" style={{ width: `${(m.invoiced / maxVal) * 100}%`, minWidth: m.invoiced > 0 ? '2px' : '0' }} />
                              <span className="text-xs text-[var(--color-text-secondary)]">{formatCurrency(m.invoiced)}</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <div className="h-4 rounded bg-emerald-400" style={{ width: `${(m.collected / maxVal) * 100}%`, minWidth: m.collected > 0 ? '2px' : '0' }} />
                              <span className="text-xs text-[var(--color-text-secondary)]">{formatCurrency(m.collected)}</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    <div className="flex items-center gap-4 mt-2 ml-20">
                      <div className="flex items-center gap-1.5">
                        <div className="w-3 h-3 rounded bg-blue-200" />
                        <span className="text-xs text-[var(--color-text-secondary)]">Invoiced</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div className="w-3 h-3 rounded bg-emerald-400" />
                        <span className="text-xs text-[var(--color-text-secondary)]">Collected</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Growth Charts */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* Client Growth */}
                  <div className="card p-6">
                    <h3 className="font-semibold text-[var(--color-text)] mb-4 flex items-center gap-2">
                      <Users className="w-5 h-5 text-blue-500" />
                      New Clients — {timeframeLabel}
                    </h3>
                    <div className="space-y-2">
                      {analytics.clientGrowth.map((m) => {
                        const maxVal = Math.max(...analytics.clientGrowth.map(r => r.newClients), 1);
                        return (
                          <div key={m.month} className="flex items-center gap-3">
                            <span className="text-xs text-[var(--color-text-secondary)] w-16 text-right">{formatMonthLabel(m.month)}</span>
                            <div className="flex-1 flex items-center gap-2">
                              <div className="h-5 rounded bg-blue-300" style={{ width: `${(m.newClients / maxVal) * 100}%`, minWidth: m.newClients > 0 ? '2px' : '0' }} />
                              <span className="text-xs font-medium text-[var(--color-text)]">{m.newClients}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Sessions Volume */}
                  <div className="card p-6">
                    <h3 className="font-semibold text-[var(--color-text)] mb-4 flex items-center gap-2">
                      <Activity className="w-5 h-5 text-teal-500" />
                      Sessions — {timeframeLabel}
                    </h3>
                    <div className="space-y-2">
                      {analytics.sessionsVolume.map((m) => {
                        const maxVal = Math.max(...analytics.sessionsVolume.map(r => r.sessions), 1);
                        return (
                          <div key={m.month} className="flex items-center gap-3">
                            <span className="text-xs text-[var(--color-text-secondary)] w-16 text-right">{formatMonthLabel(m.month)}</span>
                            <div className="flex-1 flex items-center gap-2">
                              <div className="h-5 rounded bg-teal-300" style={{ width: `${(m.sessions / maxVal) * 100}%`, minWidth: m.sessions > 0 ? '2px' : '0' }} />
                              <span className="text-xs font-medium text-[var(--color-text)]">{m.sessions}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex items-center justify-center h-48">
                <div className="text-[var(--color-text-secondary)]">No analytics data available</div>
              </div>
            )}
          </div>
        </ProFeatureGate>
      )}

      {/* Stripe Payments Tab (Pro) */}
      {activeTab === 'stripe' && (
        <ProFeatureGate feature="stripe_billing" lockedMessage="Activate PocketChart to accept credit card payments through Stripe.">
          <div className="space-y-6 max-w-2xl">
            {/* Stripe Integration Setup */}
            <div className="card p-6">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-10 h-10 rounded-lg bg-purple-100 flex items-center justify-center">
                  <Zap className="w-5 h-5 text-purple-600" />
                </div>
                <div>
                  <h3 className="font-semibold text-[var(--color-text)]">Stripe Integration</h3>
                  <p className="text-sm text-[var(--color-text-secondary)]">
                    Accept credit card payments from clients
                  </p>
                </div>
              </div>

              {!secureStorageAvailable && (
                <div className="p-3 bg-amber-50 rounded-lg mb-4">
                  <p className="text-sm text-amber-700">
                    <AlertCircle className="w-4 h-4 inline mr-1" />
                    Secure storage is not available on this system. API keys will be stored with basic
                    obfuscation only.
                  </p>
                </div>
              )}

              {stripeKeyMasked ? (
                <div className="space-y-4">
                  {!stripeCardCollapsed && (
                    <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                      <div>
                        <p className="text-sm font-medium text-[var(--color-text)]">API Key</p>
                        <p className="text-sm font-mono text-[var(--color-text-secondary)]">{stripeKeyMasked}</p>
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs text-emerald-600">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                        Connected
                      </span>
                    </div>
                  )}
                  <div className="flex items-center gap-2 flex-wrap">
                    {stripeCardCollapsed && (
                      <span className="inline-flex items-center gap-1 text-xs text-emerald-600 mr-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                        Connected
                      </span>
                    )}
                    <button
                      className="btn-ghost text-xs gap-1.5"
                      onClick={() => window.api.shell.openExternal('https://dashboard.stripe.com')}
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      View Stripe Dashboard
                    </button>
                    <button
                      className="btn-ghost text-xs gap-1.5 text-amber-600 hover:text-amber-700"
                      onClick={() => window.api.shell.openExternal('https://dashboard.stripe.com/payments')}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Issue a Refund via Stripe
                    </button>
                    <button onClick={handleRemoveStripeKey} className="btn-ghost text-xs gap-1.5 text-red-500 hover:text-red-600" title="Remove API Key">
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove Key
                    </button>
                    <div className="flex-1" />
                    <button
                      className="btn-ghost text-xs gap-1 px-2 py-1"
                      onClick={() => setStripeCardCollapsed(!stripeCardCollapsed)}
                      title={stripeCardCollapsed ? 'Show API key' : 'Hide API key'}
                    >
                      {stripeCardCollapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {showStripeSetup ? (
                    <div className="space-y-5">
                      <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-4">
                        <h4 className="font-medium text-emerald-800 mb-3">
                          <span className="inline-flex items-center gap-1.5">
                            <CheckCircle className="w-4 h-4" />
                            Recommended: Create a Restricted Key
                          </span>
                        </h4>
                        <p className="text-sm text-emerald-700 mb-3">
                          Stripe recommends using restricted keys for third-party apps. This limits what PocketChart can access.
                        </p>
                        <ol className="space-y-2 text-sm text-emerald-700">
                          <li className="flex gap-2">
                            <span className="flex-shrink-0 w-5 h-5 rounded-full bg-emerald-200 text-emerald-800 flex items-center justify-center text-xs font-bold">1</span>
                            <span>Go to your <a
                              href="https://dashboard.stripe.com/apikeys"
                              onClick={(e) => { e.preventDefault(); window.api.shell.openExternal('https://dashboard.stripe.com/apikeys'); }}
                              className="font-medium underline text-emerald-700 hover:text-emerald-900 cursor-pointer"
                            >Stripe Dashboard &rarr; API Keys</a></span>
                          </li>
                          <li className="flex gap-2">
                            <span className="flex-shrink-0 w-5 h-5 rounded-full bg-emerald-200 text-emerald-800 flex items-center justify-center text-xs font-bold">2</span>
                            <span>Click <strong>"Create restricted key"</strong></span>
                          </li>
                          <li className="flex gap-2">
                            <span className="flex-shrink-0 w-5 h-5 rounded-full bg-emerald-200 text-emerald-800 flex items-center justify-center text-xs font-bold">3</span>
                            <span>Name it <code className="bg-emerald-100 px-1 rounded">PocketChart</code></span>
                          </li>
                          <li className="flex gap-2">
                            <span className="flex-shrink-0 w-5 h-5 rounded-full bg-emerald-200 text-emerald-800 flex items-center justify-center text-xs font-bold">4</span>
                            <div>
                              <span>Set these five permissions. Leave the rest on None.</span>
                              <ul className="ml-4 mt-1 space-y-0.5 text-xs">
                                <li>• <strong>Customers</strong>: Write</li>
                                <li>• <strong>Products</strong>: Write</li>
                                <li>• <strong>Prices</strong>: Write</li>
                                <li>• <strong>Payment Links</strong>: Write</li>
                                <li>• <strong>Checkout Sessions</strong>: Read</li>
                              </ul>
                            </div>
                          </li>
                          <li className="flex gap-2">
                            <span className="flex-shrink-0 w-5 h-5 rounded-full bg-emerald-200 text-emerald-800 flex items-center justify-center text-xs font-bold">5</span>
                            <span>For the URL field, enter your business website or <code className="bg-emerald-100 px-1 rounded">https://pocketchart.app</code></span>
                          </li>
                          <li className="flex gap-2">
                            <span className="flex-shrink-0 w-5 h-5 rounded-full bg-emerald-200 text-emerald-800 flex items-center justify-center text-xs font-bold">6</span>
                            <span>Click "Create key" and copy the key (starts with <code className="bg-emerald-100 px-1 rounded">rk_live_</code> or <code className="bg-emerald-100 px-1 rounded">rk_test_</code>)</span>
                          </li>
                          <li className="flex gap-2">
                            <span className="flex-shrink-0 w-5 h-5 rounded-full bg-emerald-200 text-emerald-800 flex items-center justify-center text-xs font-bold">7</span>
                            <span>Paste it below</span>
                          </li>
                        </ol>
                      </div>

                      <div className="bg-amber-50 border border-amber-200 rounded-lg p-3">
                        <p className="text-sm text-amber-700">
                          <strong>Note:</strong> Use a <strong>Restricted key</strong> (starts with <code className="bg-amber-100 px-1 rounded">rk_</code>) for best security,
                          or a Secret key (<code className="bg-amber-100 px-1 rounded">sk_</code>) if needed.
                          Never use the Publishable key (<code className="bg-amber-100 px-1 rounded">pk_</code>).
                        </p>
                      </div>

                      <div>
                        <label className="label">Stripe API Key</label>
                        <input
                          type="password"
                          className="input font-mono"
                          placeholder="rk_live_... or rk_test_... (restricted key)"
                          value={stripeKeyInput}
                          onChange={(e) => setStripeKeyInput(e.target.value)}
                        />
                        {stripeKeyInput && stripeKeyInput.startsWith('pk_') && (
                          <p className="text-xs text-red-600 mt-1.5">This is a Publishable key. You need a Restricted key (rk_) or Secret key (sk_) instead.</p>
                        )}
                        {stripeKeyInput && !stripeKeyInput.startsWith('rk_') && !stripeKeyInput.startsWith('sk_') && !stripeKeyInput.startsWith('pk_') && stripeKeyInput.length > 3 && (
                          <p className="text-xs text-red-600 mt-1.5">This doesn't look like a valid Stripe key. It should start with "rk_" (restricted) or "sk_" (secret).</p>
                        )}
                        {stripeKeyInput && stripeKeyInput.startsWith('rk_test_') && (
                          <p className="text-xs text-amber-600 mt-1.5">Restricted test key - great for testing! Use rk_live_ for real payments.</p>
                        )}
                        {stripeKeyInput && stripeKeyInput.startsWith('rk_live_') && (
                          <p className="text-xs text-emerald-600 mt-1.5">Live restricted key - secure and ready for real payments!</p>
                        )}
                        {stripeKeyInput && stripeKeyInput.startsWith('sk_test_') && (
                          <p className="text-xs text-amber-600 mt-1.5">Secret test key detected. Consider using a restricted key (rk_) for better security.</p>
                        )}
                        {stripeKeyInput && stripeKeyInput.startsWith('sk_live_') && (
                          <p className="text-xs text-amber-600 mt-1.5">Live secret key detected. For better security, consider creating a restricted key (rk_) instead.</p>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <button className="btn-primary" onClick={handleSaveStripeKey} disabled={!stripeKeyInput.startsWith('rk_') && !stripeKeyInput.startsWith('sk_')}>
                          Save API Key
                        </button>
                        <button className="btn-ghost" onClick={() => setShowStripeSetup(false)}>Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <p className="text-sm text-[var(--color-text-secondary)]">
                        Connect your Stripe account to accept credit card payments directly from invoices. You'll need a Stripe account (free to create).
                      </p>
                      <div className="flex gap-2">
                        <button className="btn-primary gap-2" onClick={() => setShowStripeSetup(true)}>
                          <CreditCard className="w-4 h-4" />
                          Connect Stripe
                        </button>
                        <button onClick={() => window.api.shell.openExternal('https://dashboard.stripe.com/register')} className="btn-ghost gap-2">
                          <ExternalLink className="w-4 h-4" />
                          Create Stripe Account
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* ── SECTION 2: Stripe Revenue Summary ── */}
            {stripeKeyMasked && (() => {
              const stripePayments = payments.filter(
                p => p.payment_method === 'stripe' || (p.payment_method === 'card' && p.stripe_payment_intent_id)
              );
              const now = new Date();
              const thisMonthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
              const thisMonthPayments = stripePayments.filter(p => p.payment_date >= thisMonthStart);
              const stats = {
                monthlyTotal: thisMonthPayments.reduce((sum, p) => sum + p.amount, 0),
                monthlyCount: thisMonthPayments.length,
                allTimeTotal: stripePayments.reduce((sum, p) => sum + p.amount, 0),
              };

              if (stripePayments.length === 0) {
                return (
                  <div className="card p-6 text-center text-[var(--color-text-secondary)] text-sm">
                    No Stripe payments yet. Payment stats will appear here once clients pay via Stripe links.
                  </div>
                );
              }

              return (
                <div className="grid grid-cols-3 gap-4">
                  <div className="card p-4">
                    <p className="text-2xl font-bold text-[var(--color-text)]">{formatCurrency(stats.monthlyTotal)}</p>
                    <p className="text-xs text-[var(--color-text-secondary)] mt-1">This Month</p>
                  </div>
                  <div className="card p-4">
                    <p className="text-2xl font-bold text-[var(--color-text)]">{stats.monthlyCount}</p>
                    <p className="text-xs text-[var(--color-text-secondary)] mt-1">Payments This Month</p>
                  </div>
                  <div className="card p-4">
                    <p className="text-2xl font-bold text-[var(--color-text)]">{formatCurrency(stats.allTimeTotal)}</p>
                    <p className="text-xs text-[var(--color-text-secondary)] mt-1">All Time</p>
                  </div>
                </div>
              );
            })()}

            {/* ── SECTION 3: Outstanding Payment Links ── */}
            {stripeKeyMasked && (() => {
              const outstandingInvoices = invoices.filter(
                inv => inv.stripe_payment_link_id && inv.status !== 'paid' && inv.status !== 'void'
              );
              const totalOutstanding = outstandingInvoices.reduce((sum, inv) => sum + inv.total_amount, 0);

              const handleCheckSinglePayment = async (invoiceId: number) => {
                setCheckingPaymentStatus(invoiceId);
                try {
                  const result = await window.api.stripe.checkPaymentStatus(invoiceId);
                  if (result.status === 'paid') {
                    setToast('Payment received! Invoice marked as paid.');
                    await loadData();
                  } else {
                    setToast('Payment not yet received.');
                  }
                } catch (err: any) {
                  setToast(err.message || 'Failed to check payment status');
                } finally {
                  setCheckingPaymentStatus(null);
                }
              };

              const handleCheckAllPayments = async () => {
                setCheckingAll(true);
                try {
                  const result = await window.api.stripe.checkAllPendingPayments();
                  if (result.paid.length > 0) {
                    setToast(`${result.paid.length} new payment${result.paid.length > 1 ? 's' : ''} received!`);
                    await loadData();
                  } else {
                    setToast(`Checked ${result.checked} link${result.checked !== 1 ? 's' : ''} — no new payments yet.`);
                  }
                } catch (err: any) {
                  setToast(err.message || 'Failed to check payments');
                } finally {
                  setCheckingAll(false);
                }
              };

              const handleCopyLink = (url: string) => {
                navigator.clipboard.writeText(url);
                setToast('Link copied.');
              };

              return (
                <div className="card overflow-hidden">
                  <div className="flex items-center justify-between p-4 border-b border-[var(--color-border)]">
                    <div className="flex items-center gap-2">
                      <Clock className="w-5 h-5 text-amber-500" />
                      <h3 className="font-semibold text-[var(--color-text)]">
                        Outstanding Payment Links{outstandingInvoices.length > 0 ? ` (${outstandingInvoices.length})` : ''}
                      </h3>
                    </div>
                    {outstandingInvoices.length > 0 && (
                      <button
                        className="btn-ghost text-xs gap-1.5"
                        onClick={handleCheckAllPayments}
                        disabled={checkingAll}
                      >
                        {checkingAll ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                        Check All
                      </button>
                    )}
                  </div>

                  {outstandingInvoices.length === 0 ? (
                    <div className="p-8 text-center">
                      <CheckCircle className="w-6 h-6 text-emerald-400 mx-auto mb-2" />
                      <p className="text-sm text-[var(--color-text-secondary)]">No outstanding payment links</p>
                      <p className="text-xs text-[var(--color-text-secondary)]">All Stripe payment links have been paid.</p>
                    </div>
                  ) : (
                    <>
                      <div className="divide-y divide-[var(--color-border)]">
                        {outstandingInvoices.map((inv) => {
                          const daysSinceSent = Math.floor(
                            (Date.now() - new Date(inv.updated_at).getTime()) / (1000 * 60 * 60 * 24)
                          );
                          const agingColor = daysSinceSent > 14 ? 'text-red-500' : daysSinceSent > 7 ? 'text-amber-500' : 'text-[var(--color-text-secondary)]';

                          return (
                            <div key={inv.id} className="p-4 hover:bg-gray-50 cursor-pointer transition-colors" onClick={() => navigate(`/clients/${inv.client_id}`, { state: { defaultTab: 'billing', highlightInvoice: inv.id } })}>
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-4">
                                  <div>
                                    <p className="text-sm font-medium text-[var(--color-text)]">{getClientName(inv.client_id)}</p>
                                    <p className="text-xs text-[var(--color-text-secondary)]">{inv.invoice_number}</p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-3">
                                  <div className="text-right">
                                    <p className="text-sm font-semibold text-[var(--color-text)]">{formatCurrency(inv.total_amount)}</p>
                                    <p className={`text-[10px] ${agingColor}`}>
                                      {daysSinceSent === 0 ? 'Sent today' : `Sent ${daysSinceSent}d ago`}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                                    <button
                                      className="btn-ghost text-xs gap-1 px-2 py-1"
                                      onClick={() => handleCopyLink(inv.stripe_payment_link_url)}
                                      title="Copy payment link"
                                    >
                                      <Copy className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      className="btn-ghost text-xs gap-1 px-2 py-1"
                                      onClick={() => handleCheckSinglePayment(inv.id)}
                                      disabled={checkingPaymentStatus === inv.id}
                                      title="Check if paid"
                                    >
                                      {checkingPaymentStatus === inv.id ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <RefreshCw className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <div className="px-4 py-3 bg-gray-50 border-t border-[var(--color-border)] text-sm text-[var(--color-text-secondary)]">
                        Total outstanding: <span className="font-semibold text-[var(--color-text)]">{formatCurrency(totalOutstanding)}</span>
                      </div>
                    </>
                  )}
                </div>
              );
            })()}

            {/* ── SECTION 4: Stripe Payment History ── */}
            {stripeKeyMasked && (() => {
              const stripePayments = payments
                .filter(p => p.payment_method === 'stripe' || (p.payment_method === 'card' && p.stripe_payment_intent_id))
                .sort((a, b) => b.payment_date.localeCompare(a.payment_date));
              const displayedPayments = showAllStripePayments ? stripePayments : stripePayments.slice(0, 10);

              return (
                <div className="card overflow-hidden">
                  <div className="flex items-center justify-between p-4 border-b border-[var(--color-border)]">
                    <div className="flex items-center gap-2">
                      <CheckCircle className="w-5 h-5 text-emerald-500" />
                      <h3 className="font-semibold text-[var(--color-text)]">Stripe Payment History</h3>
                    </div>
                    {stripePayments.length > 10 && (
                      <button
                        className="btn-ghost text-xs"
                        onClick={() => setShowAllStripePayments(!showAllStripePayments)}
                      >
                        {showAllStripePayments ? 'Show Recent' : `View All (${stripePayments.length})`}
                      </button>
                    )}
                  </div>

                  {stripePayments.length === 0 ? (
                    <div className="p-8 text-center text-[var(--color-text-secondary)]">
                      No Stripe payments recorded yet
                    </div>
                  ) : (
                    <div className="divide-y divide-[var(--color-border)]">
                      {/* Table header */}
                      <div className="grid grid-cols-[1fr_auto_auto_auto] gap-4 px-4 py-2 text-xs font-medium text-[var(--color-text-secondary)] bg-gray-50/50">
                        <span>Client</span>
                        <span className="w-24 text-right">Amount</span>
                        <span className="w-24 text-right">Date</span>
                        <span className="w-16" />
                      </div>
                      {displayedPayments.map((payment) => {
                        const inv = invoices.find(i => i.id === payment.invoice_id);
                        return (
                          <div
                            key={payment.id}
                            className="grid grid-cols-[1fr_auto_auto_auto] gap-4 items-center px-4 py-3 hover:bg-gray-50 cursor-pointer transition-colors"
                            onClick={() => navigate(`/clients/${payment.client_id}`, { state: { defaultTab: 'billing', highlightPayment: payment.id } })}
                          >
                            <div>
                              <p className="text-sm font-medium text-[var(--color-text)]">{getClientName(payment.client_id)}</p>
                              {inv && <p className="text-[10px] text-[var(--color-text-secondary)]">{inv.invoice_number}</p>}
                            </div>
                            <p className="w-24 text-right text-sm font-medium text-emerald-600">+{formatCurrency(payment.amount)}</p>
                            <p className="w-24 text-right text-xs text-[var(--color-text-secondary)]">{payment.payment_date}</p>
                            <div className="w-16 text-right" onClick={(e) => e.stopPropagation()}>
                              {payment.stripe_payment_intent_id && (
                                <button
                                  className="btn-ghost text-xs gap-1 px-2 py-1"
                                  onClick={() => window.api.shell.openExternal(
                                    `https://dashboard.stripe.com/payments/${payment.stripe_payment_intent_id}`
                                  )}
                                  title="View payment details and issue refunds in Stripe"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {!showAllStripePayments && stripePayments.length > 10 && (
                        <div className="px-4 py-3 text-center">
                          <button
                            className="text-xs text-[var(--color-primary)] hover:underline"
                            onClick={() => setShowAllStripePayments(true)}
                          >
                            Showing {displayedPayments.length} of {stripePayments.length} payments — Show More
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </ProFeatureGate>
      )}

      {/* Modals */}
      <InvoiceModal
        isOpen={showInvoiceModal}
        onClose={() => {
          setShowInvoiceModal(false);
          setEditingInvoice(null);
        }}
        onSave={(invoice) => {
          loadData();
          // Only show payment link prompt for new invoices (not edits)
          if (!editingInvoice && stripeKeyMasked && invoice.status !== 'paid') {
            setNewlyCreatedInvoice(invoice);
          }
        }}
        clients={clients}
        entities={entities}
        feeSchedule={feeSchedule}
        invoice={editingInvoice || undefined}
      />

      <PaymentModal
        isOpen={showPaymentModal}
        onClose={() => { setShowPaymentModal(false); setPaymentClientId(undefined); }}
        onSave={() => {
          loadData();
        }}
        clients={clients}
        invoices={invoices}
        preselectedClientId={paymentClientId}
      />

      <CSVPaymentImportModal
        isOpen={showCsvImport}
        onClose={() => setShowCsvImport(false)}
        onComplete={() => loadData()}
        clients={clients}
        invoices={invoices}
      />

      {/* Problems that stop a batch of claim forms */}
      <ClaimProblemsDialog
        isOpen={claimProblemGroups !== null}
        groups={claimProblemGroups || []}
        onClose={() => setClaimProblemGroups(null)}
        onProceed={() => handleBulkGenerate(true)}
      />

      {/* CMS-1500 Preview Modal */}
      {cms1500Preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <div className="absolute inset-0 bg-black/40" onClick={() => setCms1500Preview(null)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-lg mx-4 overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--color-border)]">
              <h3 className="text-lg font-semibold text-[var(--color-text)] flex items-center gap-2">
                <CheckCircle size={20} className="text-emerald-500" />
                Claim Forms Generated
              </h3>
              <button onClick={() => setCms1500Preview(null)} className="p-1 rounded-lg hover:bg-gray-100">
                <span className="text-[var(--color-text-secondary)] text-lg">&times;</span>
              </button>
            </div>

            {/* Summary */}
            <div className="px-6 py-4 space-y-3">
              <div className="flex items-center gap-3 text-sm text-[var(--color-text)]">
                <FileText size={16} className="text-indigo-500" />
                <span>
                  {cms1500Preview.pdfs.length === 1
                    ? `1 claim form ready`
                    : `${cms1500Preview.pdfs.length} claim forms ready`}
                  {' '}({cms1500Preview.notesMarked.length} note{cms1500Preview.notesMarked.length !== 1 ? 's' : ''})
                </span>
              </div>
              <div className="bg-gray-50 rounded-lg p-3 space-y-1.5">
                {cms1500Preview.pdfs.map((pdf, i) => (
                  <div key={i} className="flex items-center gap-2 text-xs text-[var(--color-text-secondary)]">
                    <ClipboardList size={12} />
                    <span className="font-mono">{pdf.filename}</span>
                  </div>
                ))}
              </div>
              {cms1500OverriddenCount > 0 && (
                <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded p-2" data-testid="claim-made-anyway">
                  Made with {cms1500OverriddenCount} problem{cms1500OverriddenCount !== 1 ? 's' : ''} still open. You chose to go on anyway.
                </p>
              )}
              <p className="text-xs text-[var(--color-text-secondary)]">
                Open in your PDF viewer to review, then save when ready. Notes will be marked as billed after saving.
              </p>
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-[var(--color-border)]">
              <button
                className="btn-ghost text-sm"
                onClick={() => setCms1500Preview(null)}
              >
                Cancel
              </button>
              <button
                className="btn-secondary gap-1.5"
                onClick={handlePreviewOpen}
              >
                <Eye size={14} />
                Open in Viewer
              </button>
              <button
                className="btn-primary gap-1.5"
                onClick={handlePreviewSave}
                disabled={cms1500Saving}
              >
                {cms1500Saving ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Download size={14} />
                )}
                {cms1500Saving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Trial Expired Modal */}
      {showExpiredModal && <TrialExpiredModal onClose={dismissExpiredModal} />}
    </div>
  );
}
