import React, { useState, useRef } from 'react';
import { useNavigation } from '../context/NavigationContext';
import { useRuleEngine } from '../context/RuleEngineContext';
import { api } from '../services/apiClient';
import {
  Plus,
  Search,
  Check,
  AlertTriangle,
  ArrowRight,
  Edit2,
  X,
  Eye,
  EyeOff,
  Database,
  Activity
} from 'lucide-react';
import iconSource from '../assets/icons/source.png';
import iconSpinner from '../assets/icons/spinner.png';

// Custom Plug icon matching Figma 05.1 & 05.2
const PlugIcon = ({ className = 'w-5 h-5' }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0F172A" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M9 3v4" />
    <path d="M15 3v4" />
    <path d="M7 7h10v5a5 5 0 0 1-10 0V7z" />
    <path d="M12 17v2a3 3 0 0 0 3 3h2" />
    <circle cx="17" cy="22" r="1.5" fill="#2D55F5" stroke="#2D55F5" />
  </svg>
);

const INITIAL_CONNECTIONS = [
  {
    id: 'conn_sap_hana',
    name: 'SAP HANA Cloud · Production',
    engine: 'SAP HANA',
    engineCode: 'sap_bw',
    host: '858c7198..hana.prod-ap21.hanacloud.ondemand.com:443',
    database: 'SYSTEMDB',
    username: 'DBADMIN',
    latency: '135 ms',
    status: 'connected',
    typePill: 'Enterprise gold',
    iconType: 'plug',
    usedIn: ['SAP BW → S/4HANA Clean Core', 'New domain']
  },
  {
    id: 'conn_postgres_lakehouse',
    name: 'PostgreSQL Enterprise Lakehouse',
    engine: 'PostgreSQL',
    engineCode: 'postgres',
    host: 'pg-lakehouse.internal.net:5432',
    database: 'warehouse_db',
    username: 'postgres_svc',
    latency: '88 ms',
    status: 'connected',
    typePill: 'Lakehouse',
    iconType: 'plug',
    usedIn: ['Customer Master & Identity', 'Financial GL & AP Ledger']
  },
  {
    id: 'conn_mongo_atlas',
    name: 'MongoDB Atlas Operational Store',
    engine: 'MongoDB',
    engineCode: 'mongodb',
    host: 'cluster0.mongodb.net:27017',
    database: 'enterprise_crm',
    username: 'atlas_admin',
    latency: '112 ms',
    status: 'connected',
    typePill: 'NoSQL document',
    iconType: 'plug',
    usedIn: ['Customer Master & Identity']
  },
  {
    id: 'conn_snowflake',
    name: 'Snowflake Enterprise Data Cloud',
    engine: 'Snowflake',
    engineCode: 'snowflake',
    host: 'xy12345.us-east-1.snowflakecomputing.com:443',
    database: 'PROD_ANALYTICS',
    username: 'SVC_DATAX',
    latency: '145 ms',
    status: 'ready',
    typePill: 'Analytical cloud',
    iconType: 'source',
    usedIn: []
  },
  {
    id: 'conn_databricks',
    name: 'Databricks Unity Catalog Lakehouse',
    engine: 'Databricks',
    engineCode: 'databricks',
    host: 'adb-4920194819.azuredatabricks.net:443',
    database: 'gold_clean_core',
    username: 'token_auth',
    latency: '—',
    status: 'ready',
    typePill: 'Delta Lake',
    iconType: 'source',
    usedIn: []
  }
];

const ENGINE_OPTIONS = {
  sap_bw: ['SAP HANA Cloud', '443'],
  postgres: ['PostgreSQL / Neon', '5432'],
  mongodb: ['MongoDB Atlas', '27017'],
  snowflake: ['Snowflake', '443'],
  databricks: ['Databricks', '443'],
  mysql: ['MySQL', '3306'],
};
const EMPTY_CONNECTION = { name: '', engine: 'sap_bw', port: '443', host: '', database: '', username: '', password: '' };

function endpointParts(connection) {
  const separator = connection.host.lastIndexOf(':');
  return {
    host: connection.endpoint ?? connection.host.slice(0, separator),
    port: connection.port ?? connection.host.slice(separator + 1),
  };
}

export default function ConnectionsPage() {
  const { navigateTo } = useNavigation();
  const { setSourceConfig } = useRuleEngine();
  const [connections, setConnections] = useState(INITIAL_CONNECTIONS);
  const [search, setSearch] = useState('');
  const [testResult, setTestResult] = useState({});
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const passwords = useRef(new Map());
  const [showPassword, setShowPassword] = useState(false);

  const [newConn, setNewConn] = useState(EMPTY_CONNECTION);

  const openForm = (connection) => {
    setEditingId(connection?.id ?? null);
    setNewConn(connection ? {
      ...endpointParts(connection),
      name: connection.name,
      engine: connection.engineCode,
      database: connection.database,
      username: connection.username,
      password: '',
    } : EMPTY_CONNECTION);
    setShowPassword(false);
    setShowAddModal(true);
  };

  const handleTestPing = async (conn) => {
    setTestResult(previous => ({ ...previous, [conn.id]: { status: 'testing' } }));
    try {
      const data = await api.post('/test-connection', {
        ...endpointParts(conn),
        engine: conn.engineCode,
        database: conn.database,
        user: conn.username,
        password: passwords.current.get(conn.id) || '',
      });
      if (data?.success !== true) throw new Error('Connection failed');
      const measured = Number.isFinite(data.latencyMs) ? `${data.latencyMs} ms` : '—';
      setConnections(previous => previous.map(item => item.id === conn.id
        ? { ...item, status: 'connected', latency: measured }
        : item));
      setTestResult(previous => ({ ...previous, [conn.id]: { status: 'connected', message: measured === '—' ? `${conn.name} responded.` : `${conn.name} responded in ${measured}.` } }));
    } catch {
      setConnections(previous => previous.map(item => item.id === conn.id ? { ...item, status: 'failed', latency: '—' } : item));
      setTestResult(previous => ({ ...previous, [conn.id]: { status: 'failed', message: 'Check the endpoint and credentials, then try again.' } }));
    }
  };

  const handleUseInWorkflow = (conn) => {
    setSourceConfig(previous => ({
      ...previous,
      ...endpointParts(conn),
      engine: conn.engineCode,
      database: conn.database,
      user: conn.username,
      password: '',
      connectionUri: '',
      fileData: null,
      isLiveConnected: false,
    }));
    navigateTo('canvas');
  };

  const handleSaveConnection = (event) => {
    event.preventDefault();
    const existing = connections.find(conn => conn.id === editingId);
    const id = editingId ?? crypto.randomUUID();
    const endpoint = newConn.host.trim();
    const connection = {
      id,
      name: newConn.name.trim(),
      engine: ENGINE_OPTIONS[newConn.engine][0],
      engineCode: newConn.engine,
      endpoint,
      host: `${endpoint}:${newConn.port}`,
      port: newConn.port,
      database: newConn.database.trim(),
      username: newConn.username.trim(),
      latency: '—',
      status: 'ready',
      typePill: existing?.engineCode === newConn.engine ? existing.typePill : '',
      iconType: existing?.iconType ?? 'plug',
      usedIn: existing?.usedIn ?? [],
    };
    if (newConn.password) passwords.current.set(id, newConn.password);
    else if (existing && (existing.host !== connection.host || existing.username !== connection.username || existing.engineCode !== connection.engineCode || existing.database !== connection.database)) passwords.current.delete(id);
    setConnections(previous => existing ? previous.map(item => item.id === id ? connection : item) : [connection, ...previous]);
    setTestResult(previous => ({ ...previous, [id]: undefined }));
    setShowAddModal(false);
    setNewConn(EMPTY_CONNECTION);
  };

  const connectedCount = connections.filter(connection => connection.status === 'connected').length;
  const readyCount = connections.filter(connection => connection.status === 'ready').length;
  const failedCount = connections.length - connectedCount - readyCount;
  const latencies = connections.map(connection => parseInt(connection.latency, 10)).filter(Number.isFinite);
  const meanLatency = latencies.length ? `${Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length)} ms` : '—';
  const workflowCount = new Set(connections.flatMap(connection => connection.usedIn)).size;

  const filteredConnections = connections.filter(c => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      c.name.toLowerCase().includes(q) ||
      c.engine.toLowerCase().includes(q) ||
      c.host.toLowerCase().includes(q) ||
      c.database.toLowerCase().includes(q)
    );
  });

  return (
    <section className="bg-[#F3F4F8] min-h-[var(--studio-content-height)] font-sans">
        {/* Top Header Row matching 05.1 */}
        <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 bg-white border-b border-slate-200 px-4 sm:px-8 py-6">
          <div>
            <h1 className="text-3xl sm:text-[34px] font-bold text-[#0A0F1F] tracking-tight">
              Connections &amp; vault
            </h1>
            <p className="text-sm text-[#474E61] mt-1">
              Authenticated sources, warehouses and target lakehouses, with live health checks.
            </p>
          </div>

          {/* Search + Add Connection Button */}
          <div className="flex items-center gap-3 flex-wrap">
            <div className="relative w-full sm:w-[280px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                aria-label="Search connections"
                placeholder="Search connections, hosts..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-3.5 py-2 bg-white border border-slate-200 rounded-full text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 shadow-2xs transition-all"
              />
            </div>

            <button
              onClick={() => openForm()}
              className="px-4 py-2 rounded-xl bg-[#2D55F5] hover:bg-[#2045DC] text-white text-xs font-semibold shadow-2xs hover:shadow transition-all cursor-pointer flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>Add connection</span>
            </button>
          </div>
        </header>
        <div className="space-y-6 px-4 py-7 sm:px-8">

        {/* 4 Metric Cards Row matching 05.1 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-2xs">
            <span className="text-xs font-medium text-slate-500">Connections</span>
            <div className="text-2xl font-bold text-slate-900 mt-1">{connections.length}</div>
            <p className="text-xs text-slate-500 mt-1">{connectedCount} connected · {readyCount} ready{failedCount > 0 && ` · ${failedCount} failed`}</p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-2xs">
            <span className="text-xs font-medium text-slate-500">Mean latency</span>
            <div className="text-2xl font-bold text-slate-900 mt-1">{meanLatency}</div>
            <p className="text-xs text-slate-500 mt-1">Across tested endpoints</p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-2xs">
            <span className="text-xs font-medium text-slate-500">Workflows using them</span>
            <div className="text-2xl font-bold text-slate-900 mt-1">{workflowCount}</div>
            <p className="text-xs text-slate-500 mt-1">Across configured connections</p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-2xs">
            <span className="text-xs font-medium text-slate-500">Connection credentials</span>
            <div className="text-2xl font-bold text-slate-900 mt-1">Session only</div>
            <p className="text-xs text-slate-500 mt-1">Cleared when you leave this page</p>
          </div>
        </div>

        {filteredConnections.length === 0 && <p role="status" className="text-sm text-slate-600">No matching connections.</p>}
        {/* 2-Column Connections Grid matching 05.1 */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredConnections.map((conn) => {
            const result = testResult[conn.id];
            const isTesting = result?.status === 'testing';

            return (
              <div
                key={conn.id}
                className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-2xs flex flex-col justify-between space-y-4 hover:shadow-sm transition-all"
              >
                <div className="space-y-4">
                  {/* Top Row: Icon + Title & Type Pill + Status Badge */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-center shrink-0">
                        {conn.iconType === 'source' ? (
                          <img src={iconSource} alt="database" className="w-6 h-6 object-contain" />
                        ) : (
                          <PlugIcon className="w-5 h-5" />
                        )}
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-slate-900 leading-snug">
                            {conn.name}
                          </h3>
                          {conn.typePill && <span className="px-2 py-0.5 rounded-full text-xs border border-slate-200 text-slate-700">{conn.typePill}</span>}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5 break-all">
                          {conn.engine} · {conn.host}
                        </p>
                      </div>
                    </div>

                    {/* Status badge */}
                    <div className="shrink-0">
                      {conn.status === 'connected' ? (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1.5">
                          Connected
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-50 text-slate-600 border border-slate-200 flex items-center gap-1.5">
                          {conn.status === 'failed' ? 'Failed' : 'Ready'}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* 3 Info Boxes: Database, Username, Latency */}
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="bg-[#EBEFFF] rounded-xl p-3">
                      <span className="text-[10px] font-medium text-slate-400 block">Database</span>
                      <span className="font-medium text-xs text-slate-900 block truncate mt-0.5">
                        {conn.database}
                      </span>
                    </div>
                    <div className="bg-[#EBEFFF] rounded-xl p-3">
                      <span className="text-[10px] font-medium text-slate-400 block">Username</span>
                      <span className="font-medium text-xs text-slate-900 block truncate mt-0.5">
                        {conn.username}
                      </span>
                    </div>
                    <div className="bg-[#EBEFFF] rounded-xl p-3">
                      <span className="text-[10px] font-medium text-slate-400 block">Latency</span>
                      <span className="font-medium text-xs text-slate-900 block truncate mt-0.5">
                        {conn.latency}
                      </span>
                    </div>
                  </div>

                  {/* Used in row */}
                  <div className="flex items-center gap-1.5 flex-wrap text-xs">
                    <span className="text-slate-400">Used in</span>
                    {conn.usedIn && conn.usedIn.length > 0 ? (
                      conn.usedIn.map((flow, fIdx) => (
                        <span
                          key={fIdx}
                          className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-medium"
                        >
                          {flow}
                        </span>
                      ))
                    ) : (
                      <span className="text-slate-400">No workflows yet</span>
                    )}
                  </div>

                  {/* Test Ping States Feedback Banner matching 05.3 */}
                  {result && (
                    <div role="status">
                      {result.status === 'testing' || isTesting ? (
                        <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 flex items-start gap-2.5 text-blue-950">
                          <img src={iconSpinner} alt="Testing" className="w-4 h-4 animate-spin shrink-0 mt-0.5" />
                          <div>
                            <h4 className="text-xs font-bold text-blue-900">Testing</h4>
                            <p className="text-xs text-slate-600 mt-0.5">Pinging endpoint and discovering tables...</p>
                          </div>
                        </div>
                      ) : result.status === 'connected' ? (
                        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 flex items-start gap-2.5 text-emerald-950">
                          <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                          <div>
                            <h4 className="text-xs font-bold text-emerald-900">Connected</h4>
                            <p className="text-xs text-emerald-800 mt-0.5">{result.message}</p>
                          </div>
                        </div>
                      ) : (
                        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 flex items-start gap-2.5 text-rose-950">
                          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                          <div>
                            <h4 className="text-xs font-bold text-rose-900">Connection failed</h4>
                            <p className="text-xs text-rose-800 mt-0.5">{result.message}</p>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Bottom Actions Row matching 05.1 */}
                <div className="flex items-center flex-wrap gap-2 justify-between">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleTestPing(conn)}
                      disabled={isTesting}
                      className="px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Activity className={`w-3.5 h-3.5 text-slate-800 dark:text-slate-200 stroke-[2] ${isTesting ? 'animate-pulse' : ''}`} />
                      <span>{isTesting ? 'Testing...' : 'Test ping'}</span>
                    </button>

                    <button
                      onClick={() => openForm(conn)}
                      disabled={isTesting}
                      className="w-8 h-8 rounded-xl bg-transparent hover:bg-slate-100 dark:hover:bg-white/[0.08] flex items-center justify-center text-slate-900 dark:text-white transition-colors cursor-pointer"
                      title="Edit connection"
                    >
                      <Edit2 className="w-3.5 h-3.5 stroke-[2]" />
                    </button>
                  </div>

                  <button
                    onClick={() => handleUseInWorkflow(conn)}
                    className="px-3 py-3 rounded-xl bg-[#2D55F5] hover:bg-[#2045DC] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <span>Use in workflow</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Modal: Add database connection matching 05.2 */}
        {showAddModal && (
          <div className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs flex items-center justify-center p-4 z-50">
            <div role="dialog" aria-modal="true" aria-labelledby="connection-form-title" onKeyDown={event => { if (event.key === 'Escape') setShowAddModal(false); }} className="w-full max-w-[560px] max-h-[calc(100dvh-2rem)] overflow-auto bg-white rounded-3xl border border-slate-200 shadow-2xl animate-in fade-in zoom-in-95 duration-150">
              {/* Header */}
              <div className="flex items-center justify-between px-6 py-5 border-b border-slate-200">
                <div className="flex items-center gap-3">
                  <div>
                    <p className="text-[11px] font-medium text-slate-500">
                      Connect a source database or analytical warehouse
                    </p>
                    <h3 id="connection-form-title" className="text-2xl font-semibold text-slate-900 leading-tight">
                      {editingId ? 'Edit database connection' : 'Add database connection'}
                    </h3>
                  </div>
                </div>
                <button
                  aria-label="Close"
                  onClick={() => setShowAddModal(false)}
                  className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Form matching 05.2 */}
              <form onSubmit={handleSaveConnection} className="space-y-4 px-6 pt-5">
                <div className="space-y-1">
                  <label htmlFor="connection-name" className="text-[13px] font-medium text-slate-900">Display name</label>
                  <input
                    type="text"
                    placeholder="e.g. SAP HANA · Production"
                    id="connection-name" value={newConn.name}
                    onChange={(e) => setNewConn({ ...newConn, name: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-blue-500"
                    required
                  />
                </div>

                {/* Engine + Port */}
                <div className="grid grid-cols-12 gap-3">
                  <div className="col-span-9 space-y-1">
                    <label htmlFor="connection-engine" className="text-[13px] font-medium text-slate-900">Engine</label>
                    <div className="relative">
                      <select
                        id="connection-engine" value={newConn.engine}
                        onChange={(e) => setNewConn({ ...newConn, engine: e.target.value, port: ENGINE_OPTIONS[e.target.value][1] })}
                        className="w-full pl-3 pr-8 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-blue-500 appearance-none"
                      >
                        <option value="sap_bw">SAP HANA Cloud</option>
                        <option value="postgres">PostgreSQL / Neon</option>
                        <option value="mongodb">MongoDB Atlas</option>
                        <option value="snowflake">Snowflake</option>
                        <option value="databricks">Databricks</option>
                        <option value="mysql">MySQL</option>
                      </select>
                      <Database className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>
                    <p className="text-[10px] text-slate-400">
                      Also: PostgreSQL / Neon, MongoDB Atlas, Snowflake, MySQL
                    </p>
                  </div>

                  <div className="col-span-3 space-y-1">
                    <label htmlFor="connection-port" className="text-[13px] font-medium text-slate-900">Port</label>
                    <input
                      type="number" min="1" max="65535"
                      placeholder="443"
                      id="connection-port" value={newConn.port}
                      onChange={(e) => setNewConn({ ...newConn, port: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-blue-500 font-sans"
                      required
                    />
                  </div>
                </div>

                {/* Host endpoint */}
                <div className="space-y-1">
                  <label htmlFor="connection-host" className="text-[13px] font-medium text-slate-900">Host endpoint</label>
                  <input
                    type="text"
                    placeholder="xxxx.hanacloud.ondemand.com"
                    id="connection-host" value={newConn.host}
                    onChange={(e) => setNewConn({ ...newConn, host: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-sans text-slate-900 focus:outline-none focus:border-blue-500"
                    required
                  />
                </div>

                {/* Database name + Username */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="connection-database" className="text-[13px] font-medium text-slate-900">Database name</label>
                    <input
                      type="text"
                      placeholder="SYSTEMDB"
                      id="connection-database" value={newConn.database}
                      onChange={(e) => setNewConn({ ...newConn, database: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-sans text-slate-900 focus:outline-none focus:border-blue-500"
                      required
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="connection-username" className="text-[13px] font-medium text-slate-900">Username</label>
                    <input
                      type="text"
                      placeholder="DBADMIN"
                      id="connection-username" value={newConn.username}
                      onChange={(e) => setNewConn({ ...newConn, username: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-sans text-slate-900 focus:outline-none focus:border-blue-500"
                      required
                    />
                  </div>
                </div>

                {/* Password / token with eye toggle */}
                <div className="space-y-1">
                  <label htmlFor="connection-password" className="text-[13px] font-medium text-slate-900">Password / token</label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      placeholder="••••••••"
                      id="connection-password" value={newConn.password}
                      onChange={(e) => setNewConn({ ...newConn, password: e.target.value })}
                      className="w-full pl-3 pr-10 py-2 rounded-xl border border-slate-200 bg-white text-xs font-sans text-slate-900 focus:outline-none focus:border-blue-500"
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword(p => !p)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-400">
                    Used for connection tests on this page.
                  </p>
                </div>

                {/* Footer Buttons */}
                <div className="-mx-6 px-6 py-3.5 flex items-center justify-end gap-3 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setShowAddModal(false)}
                    className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-xl bg-[#2D55F5] hover:bg-[#2045DC] text-white text-xs font-bold shadow-xs hover:shadow transition-all cursor-pointer flex items-center gap-1.5"
                  >
                    <span>Save connection</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
