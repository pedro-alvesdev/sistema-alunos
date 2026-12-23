// =====================================================================
// 1. CONFIGURAÇÃO SUPABASE E ESTADO GLOBAL
// =====================================================================
const SUPABASE_URL = 'https://nuhkdkiukqrlhdvnaiel.supabase.co';
const SUPABASE_KEY = 'sb_publishable_2Rd5khY_SUm3vBA3u5ZsHw_ps50tcTK';
const _supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

let allStudents = [];
let allAttendances = [];
let filteredStudents = [];
let filteredAttendances = [];
let editingStudent = null;
let isAuthenticated = false;
let currentUser = null;
let currentScreen = 'management';
let selectedDate = new Date(new Date().setHours(12, 0, 0, 0));
let selectedStudentsForAssign = new Set();
let importErrors = [];
let isUploadCardVisible = false;
let isFetecActive = false;
let currentLab = 'steam';
let allAssignments = [];
let assignmentsMap = new Map();
let allProjects = [];
let allStages = [];
let selectedAdminProjectId = null;
let allProgress = [];
let allEvents = [];
let allSchedules = [];
let allClassLogs = [];
let visibleStudentsLimit = 100;

const defaultConfig = {
  page_title: "Laboratório STEAM",
  filter_title: "Filtros",
  student_list_title: "Lista de Alunos",
  background_color: "#0f172a",
  card_color: "#1e293b",
  text_color: "#e2e8f0",
  primary_button_color: "#3b82f6",
  secondary_button_color: "#475569",
  font_size: 16
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let delegatedEventsInitialized = false;

function initDelegatedEvents() {
  if (delegatedEventsInitialized) return;
  delegatedEventsInitialized = true;

  const app = document.getElementById('app');
  if (!app) return;

  const normNull = (v) => (v && v !== 'null' && v !== 'undefined') ? v : null;
  const normNum = (v) => {
    const clean = normNull(v);
    if (clean === null) return null;
    const n = Number(clean);
    return Number.isNaN(n) ? null : n;
  };

  app.addEventListener('click', (e) => {
    const actionEl = e.target.closest('[data-action]');
    if (!actionEl || !app.contains(actionEl)) return;

    const action = actionEl.dataset.action;
    if (action === 'edit-student') {
      openEditModal(actionEl.dataset.ra);
    } else if (action === 'delete-student') {
      deleteStudent(actionEl.dataset.id);
    } else if (action === 'save-fetec-eval') {
      saveFetecEval(
        normNull(actionEl.dataset.ra),
        normNum(actionEl.dataset.grupo),
        normNull(actionEl.dataset.lado),
        actionEl.dataset.cardId
      );
    } else if (action === 'show-eval-log') {
      showEvaluationLog(actionEl.dataset.key);
    } else if (action === 'delete-admin-project') {
      e.stopPropagation();
      deleteProject(actionEl.dataset.id);
    } else if (action === 'select-admin-project') {
      selectAdminProject(actionEl.dataset.id, actionEl.dataset.name);
    } else if (action === 'delete-admin-stage') {
      deleteStage(actionEl.dataset.id);
    } else if (action === 'save-team-progress') {
      saveTeamProgress(
        normNull(actionEl.dataset.lado),
        normNum(actionEl.dataset.grupo),
        normNull(actionEl.dataset.projetoId),
        normNull(actionEl.dataset.etapaId)
      );
    } else if (action === 'delete-horario') {
      deleteData('horario_aulas', actionEl.dataset.id, 'allSchedules', renderHorariosFixos);
    } else if (action === 'delete-evento') {
      deleteData('calendario_eventos', actionEl.dataset.id, 'allEvents', renderEventosGlobais);
    } else if (action === 'registrar-aula') {
      registrarAulaNoBanco(
        actionEl.dataset.date,
        actionEl.dataset.sede,
        actionEl.dataset.serie,
        actionEl.dataset.turma,
        actionEl.dataset.status,
        normNull(actionEl.dataset.lado)
      );
    }
  });

  app.addEventListener('change', (e) => {
    const target = e.target;
    if (target.matches('.student-checkbox[data-ra]')) {
      const ra = target.dataset.ra;
      if (target.checked) selectedStudentsForAssign.add(ra);
      else selectedStudentsForAssign.delete(ra);
    } else if (target.matches('.presence-checkbox[data-ra]')) {
      togglePresence(target.dataset.ra, target.checked);
    }
  });
}

function getLabLabel(lab = currentLab) {
  return lab === 'steam' ? 'STEAM' : 'CIÊNCIAS';
}

function getLocalDateKey(date = new Date()) {
  return date.getFullYear() + '-' +
    String(date.getMonth() + 1).padStart(2, '0') + '-' +
    String(date.getDate()).padStart(2, '0');
}

async function loadSystemConfig() {
  try {
    const { data, error } = await _supabase
      .from('configuracoes_sistema')
      .select('ativo')
      .eq('chave', 'fetec_ativo')
      .maybeSingle();

    if (error) throw error;
    isFetecActive = Boolean(data?.ativo);
  } catch (err) {
    console.error("Erro ao carregar configurações:", err);
    isFetecActive = false;
  }
}

// =====================================================================
// 2. ÍNDICE EM MEMÓRIA E CARREGAMENTO PARALELO (SUPABASE)
// =====================================================================
function rebuildAssignmentsMap() {
  assignmentsMap.clear();
  for (const a of allAssignments) {
    const key = `${String(a.disciplina).toLowerCase()}|${String(a.ra_aluno).trim()}`;
    assignmentsMap.set(key, a);
  }
}

function getStudentAssignment(ra) {
  if (!ra) return { lado: null, grupo: null };
  const key = `${String(currentLab).toLowerCase()}|${String(ra).trim()}`;
  return assignmentsMap.get(key) || { lado: null, grupo: null };
}

async function fetchTablePaginated(table, columns = '*', pageSize = 1000) {
  const { data: firstPage, count, error } = await _supabase
    .from(table)
    .select(columns, { count: 'exact' })
    .range(0, pageSize - 1);

  if (error) throw error;
  if (!count || count <= pageSize) return firstPage || [];

  const totalPages = Math.ceil(count / pageSize);
  const requests = [];

  for (let p = 1; p < totalPages; p++) {
    requests.push(
      _supabase
        .from(table)
        .select(columns)
        .range(p * pageSize, (p + 1) * pageSize - 1)
    );
  }

  const responses = await Promise.all(requests);
  let allRows = firstPage || [];

  for (const res of responses) {
    if (res.error) throw res.error;
    if (res.data) allRows = allRows.concat(res.data);
  }

  return allRows;
}

async function refreshData() {
  showLoading("Sincronizando Banco de Dados...");
  const progressEl = document.getElementById('loader-progress');

  try {
    if (progressEl) progressEl.innerText = "Carregando dados em paralelo...";
    const isAdmin = Boolean(currentUser && currentUser.includes('admin'));

    // Avaliadores da FETEC baixam apenas alunos e vínculos (mais rápido no celular)
    if (!isAdmin) {
      const [assignments, students] = await Promise.all([
        fetchTablePaginated('lab_assignments', 'ra_aluno, disciplina, lado, grupo'),
        fetchTablePaginated('students', 'id, ra, nome_aluno, sede, serie, nome_turma, parte_sala, grupo')
      ]);

      allAssignments = assignments;
      rebuildAssignmentsMap();
      allStudents = students;

      if (currentScreen === 'evaluation') applyEvalList();
      showToast("Sincronização concluída!", "success");
      return;
    }

    const dKey = getLocalDateKey(selectedDate);

    const [
      assignments,
      students,
      attRes,
      projRes,
      stageRes,
      progRes,
      evRes,
      schRes,
      logRes
    ] = await Promise.all([
      fetchTablePaginated('lab_assignments', 'ra_aluno, disciplina, lado, grupo'),
      fetchTablePaginated('students', 'id, ra, nome_aluno, sede, serie, nome_turma, parte_sala, grupo'),
      _supabase.from('attendance').select('*').eq('data_presenca', dKey),
      _supabase.from('projetos').select('*'),
      _supabase.from('etapas_projeto').select('*'),
      _supabase.from('progresso_equipes').select('*'),
      _supabase.from('calendario_eventos').select('*'),
      _supabase.from('horario_aulas').select('*'),
      _supabase.from('registro_diario_aulas').select('*')
    ]);

    for (const res of [attRes, projRes, stageRes, progRes, evRes, schRes, logRes]) {
      if (res.error) throw res.error;
    }

    allAssignments = assignments;
    rebuildAssignmentsMap();

    allStudents = students;
    allAttendances = attRes.data || [];
    allProjects = projRes.data || [];
    allStages = stageRes.data || [];
    allProgress = progRes.data || [];
    allEvents = evRes.data || [];
    allSchedules = schRes.data || [];
    allClassLogs = logRes.data || [];

    if (currentScreen === 'management') applyFilters();
    else if (currentScreen === 'attendance') applyAttendanceFilters();
    else if (currentScreen === 'evaluation') applyEvalList();
    else if (currentScreen === 'tracking') applyTrackingList();
    else if (currentScreen === 'results') generateRanking();

    showToast("Sincronização concluída!", "success");
  } catch (err) {
    console.error("Erro crítico:", err);
    showToast("Falha na sincronização", "error");
  } finally {
    hideLoading();
  }
}

// =====================================================================
// 3. LOGIN (SUPABASE AUTH), SESSÃO, NAVEGAÇÃO E LOADING
// =====================================================================
function showLoginScreen() {
  const config = defaultConfig;
  const app = document.getElementById('app');
  app.style.background = `linear-gradient(135deg, ${config.background_color}, #1e293b)`;

  app.innerHTML = `
    <div class="w-full h-full flex items-center justify-center p-4">
      <div class="rounded-2xl shadow-2xl p-8 max-w-md w-full" style="background-color: ${config.card_color}">
        <div class="text-center mb-8">
          <h1 class="font-bold mb-2 text-white text-2xl">${config.page_title}</h1>
          <p class="text-sm text-slate-400">Portal de Avaliação e Gestão</p>
        </div>

        <form id="login-form" class="space-y-4 mb-8">
          <div class="flex items-center justify-between gap-2">
            <label class="text-xs text-slate-500 uppercase font-bold">Administração</label>
            <div class="flex bg-slate-900 p-1 rounded-lg border border-slate-700 text-[10px] font-bold">
              <label class="cursor-pointer">
                <input type="radio" name="admin-lab" value="steam" checked class="hidden peer">
                <span class="px-2.5 py-1 rounded block text-slate-400 peer-checked:bg-blue-600 peer-checked:text-white transition-all">🛠️ STEAM</span>
              </label>
              <label class="cursor-pointer">
                <input type="radio" name="admin-lab" value="ciencias" class="hidden peer">
                <span class="px-2.5 py-1 rounded block text-slate-400 peer-checked:bg-emerald-600 peer-checked:text-white transition-all">🧪 Ciências</span>
              </label>
            </div>
          </div>
          <input type="password" id="access-code" required minlength="6"
            class="w-full p-4 border-2 border-slate-700 bg-slate-900 rounded-lg text-center text-2xl tracking-widest font-mono text-white focus:border-blue-500 outline-none"
            placeholder="••••••">
          <button type="submit" class="w-full py-4 rounded-lg font-semibold text-white bg-blue-600 hover:bg-blue-500 transition-all">
            🔓 Acessar Gestão
          </button>
        </form>

        ${isFetecActive ? `
          <div class="relative flex py-4 items-center">
            <div class="flex-grow border-t border-slate-700"></div>
            <span class="flex-shrink mx-4 text-slate-500 text-xs uppercase italic">ou avalie um projeto</span>
            <div class="flex-grow border-t border-slate-700"></div>
          </div>
          <form id="fetec-login-form" class="space-y-3">
            <label class="text-xs text-emerald-400 uppercase font-bold block">Código da FETEC (Avaliadores)</label>
            <input type="password" id="fetec-code" required minlength="6"
              class="w-full p-3 border-2 border-slate-700 bg-slate-900 rounded-lg text-center text-xl tracking-widest font-mono text-white focus:border-emerald-500 outline-none"
              placeholder="Código do dia">
            <button type="submit" class="w-full py-4 rounded-lg font-semibold text-white bg-emerald-600 hover:bg-emerald-500 transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-900/20">
              ⭐ Avaliar FETEC
            </button>
          </form>
        ` : ''}
      </div>
    </div>`;

  // Login Administrador (STEAM ou Ciências)
  document.getElementById('login-form').onsubmit = async (e) => {
    e.preventDefault();
    const code = document.getElementById('access-code').value.trim();
    const selectedLab = document.querySelector('input[name="admin-lab"]:checked').value;
    const email = selectedLab === 'steam' ? 'steam@lab.local' : 'ciencias@lab.local';

    showLoading("Validando acesso...");
    try {
      const { data, error } = await _supabase.auth.signInWithPassword({ email, password: code });

      if (error || !data.session) {
        hideLoading();
        showToast("Código inválido!", "error");
        return;
      }

      aplicarSessaoUsuario(data.session.user.email);
      await loadSystemConfig();
      showToast(`Bem-vindo! Modo: ${getLabLabel()}`, "success");
      await refreshData();
      switchScreen('management');
    } catch (err) {
      hideLoading();
      console.error("Erro no login:", err);
      showToast("Erro ao validar acesso", "error");
    }
  };

  // Login Avaliador FETEC (código único do dia)
  const fetecForm = document.getElementById('fetec-login-form');
  if (fetecForm) {
    fetecForm.onsubmit = async (e) => {
      e.preventDefault();
      const code = document.getElementById('fetec-code').value.trim();

      showLoading("Validando código FETEC...");
      try {
        await loadSystemConfig();
        if (!isFetecActive) {
          hideLoading();
          showToast("O módulo FETEC está desativado no momento.", "error");
          showLoginScreen();
          return;
        }

        const { data, error } = await _supabase.auth.signInWithPassword({
          email: 'fetec@lab.local',
          password: code
        });

        if (error || !data.session) {
          hideLoading();
          showToast("Código da FETEC inválido!", "error");
          return;
        }

        aplicarSessaoUsuario(data.session.user.email);
        showToast("Acesso de Avaliação FETEC liberado!", "success");
        await refreshData();
        renderEvaluationScreen();
      } catch (err) {
        hideLoading();
        console.error("Erro no login FETEC:", err);
        showToast("Erro ao validar código FETEC", "error");
      }
    };
  }
}

function aplicarSessaoUsuario(email) {
  isAuthenticated = true;
  if (email === 'steam@lab.local') {
    currentLab = 'steam';
    currentUser = 'admin_steam';
  } else if (email === 'ciencias@lab.local') {
    currentLab = 'ciencias';
    currentUser = 'admin_ciencias';
  } else {
    currentLab = 'steam';
    currentUser = 'avaliador_fetec_full';
  }
}

function showLoading(msg = "Sincronizando Laboratório...") {
  const overlay = document.getElementById('loading-overlay');
  if (!overlay) return;
  const progressEl = document.getElementById('loader-progress');
  if (progressEl) progressEl.innerText = msg;

  overlay.style.display = "flex";
  overlay.classList.remove('hidden');
  setTimeout(() => { overlay.style.opacity = "1"; }, 10);
}

function hideLoading() {
  const overlay = document.getElementById('loading-overlay');
  if (!overlay) return;

  overlay.style.opacity = "0";
  setTimeout(() => {
    overlay.classList.add('hidden');
    overlay.style.display = "none";
  }, 200);
}

function renderNavigationHeader() {
  const config = defaultConfig;
  const isAdmin = isAuthenticated === true && Boolean(currentUser && currentUser.includes('admin'));

  return `
    <header class="mb-8">
      <div class="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 mb-6">
        <div>
          <h1 class="font-bold text-white text-3xl">${config.page_title}</h1>
          <p class="text-emerald-400 text-xs font-bold uppercase tracking-wider">${isAdmin ? `Modo Administrador • ${getLabLabel()}` : 'Módulo de Avaliação FETEC'}</p>
        </div>
        <button onclick="handleLogout()" class="px-4 py-2 rounded-lg font-semibold text-white bg-slate-700 hover:bg-slate-600 border border-slate-600">🚪 Sair / Voltar</button>
      </div>

      ${isAdmin ? `
        <div class="flex flex-wrap gap-2 sm:gap-3">
          <button onclick="switchScreen('management')" class="flex-1 min-w-[120px] px-4 py-3 rounded-lg font-semibold text-sm ${currentScreen === 'management' ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-400'}">📊 Gestão</button>
          <button onclick="switchScreen('attendance')" class="flex-1 min-w-[120px] px-4 py-3 rounded-lg font-semibold text-sm ${currentScreen === 'attendance' ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-400'}">✅ Frequência</button>
          <button onclick="switchScreen('tracking')" class="flex-1 min-w-[120px] px-4 py-3 rounded-lg font-semibold text-sm ${currentScreen === 'tracking' ? 'bg-purple-600 text-white' : 'bg-slate-800 text-slate-400'}">📍 Acompanhamento</button>

          ${isFetecActive ? `
            <button onclick="switchScreen('evaluation')" class="flex-1 min-w-[120px] px-4 py-3 rounded-lg font-semibold text-sm ${currentScreen === 'evaluation' ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-400'}">⭐ FETEC</button>
            <button onclick="switchScreen('results')" class="flex-1 min-w-[120px] px-4 py-3 rounded-lg font-semibold text-sm ${currentScreen === 'results' ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-400'}">📈 Resultados</button>
          ` : ''}
        </div>
      ` : ''}
    </header>`;
}

function switchScreen(s) {
  const isAdmin = isAuthenticated === true && Boolean(currentUser && currentUser.includes('admin'));
  if (!isAdmin && s !== 'evaluation') {
    renderEvaluationScreen();
    return;
  }

  currentScreen = s;
  document.getElementById('app').innerHTML = '';

  if (s === 'management') renderManagementScreen();
  else if (s === 'attendance') renderAttendanceScreen();
  else if (s === 'evaluation') renderEvaluationScreen();
  else if (s === 'results') renderResultsScreen();
  else if (s === 'tracking') renderTrackingScreen();
}

async function handleLogout() {
  try {
    await Promise.all([
      _supabase.auth.signOut(),
      loadSystemConfig()
    ]);
  } catch (err) {
    console.error("Erro ao encerrar sessão:", err);
  }
  sessionStorage.clear();

  isAuthenticated = false;
  currentUser = null;
  currentLab = 'steam';
  currentScreen = 'login';
  visibleStudentsLimit = 100;

  allStudents = [];
  allAssignments = [];
  assignmentsMap.clear();
  allAttendances = [];
  allProjects = [];
  allStages = [];
  allProgress = [];
  allEvents = [];
  allSchedules = [];
  allClassLogs = [];

  showToast("Sessão encerrada com sucesso", "info");
  showLoginScreen();
}

// =====================================================================
// 4. TELA DE GESTÃO DE ALUNOS E MODAIS
// =====================================================================
function renderManagementScreen() {
  const config = defaultConfig;
  const app = document.getElementById('app');
  const isSteam = currentLab === 'steam';

  app.style.background = isSteam
    ? `linear-gradient(135deg, ${config.background_color}, #1e293b)`
    : `linear-gradient(135deg, #0c4a6e, #0f172a)`;

  app.innerHTML = `
    <div class="min-h-full p-4 md:p-8">
      <div class="max-w-7xl mx-auto">
        ${renderNavigationHeader()}
        <div class="flex justify-end mb-4 no-print">
          ${isSteam ? `
            <div class="bg-slate-800/50 p-2 rounded-lg border border-slate-700 flex items-center gap-3 shadow-lg">
              <span class="text-[10px] uppercase font-bold text-slate-400">Módulo FETEC</span>
              <label class="switch scale-75">
                <input type="checkbox" onchange="toggleFetecSystem(this.checked)" ${isFetecActive ? 'checked' : ''}>
                <span class="slider"></span>
              </label>
            </div>` : `<div class="bg-blue-900/20 p-2 px-4 rounded-lg border border-blue-800/30 text-blue-400 text-[10px] uppercase font-black tracking-widest italic">Modo Ciências Ativo</div>`}
        </div>
        <div class="rounded-xl shadow-lg p-6 mb-6" style="background-color: ${config.card_color}">
          <div class="grid grid-cols-1 md:grid-cols-4 gap-4 mb-4">
            ${renderFilterSelects('management')}
          </div>
          <input type="text" id="search-nome" oninput="applyFilters()" placeholder="🔎 Buscar por Nome..." class="w-full p-3 rounded-lg bg-slate-900 border border-slate-600 text-white">
        </div>
        <div class="rounded-xl shadow-lg p-6" style="background-color: ${config.card_color}">
          <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 mb-6">
            <h2 class="font-semibold text-white text-xl uppercase">👥 Lista ${getLabLabel()} (<span id="student-count">0</span>)</h2>
            <div class="flex flex-wrap gap-2">
              <button onclick="openCalendarManagementModal()" class="bg-amber-600 hover:bg-amber-500 text-white px-4 py-2 rounded-lg text-sm transition-all shadow-lg">📅 Calendário</button>
              <button onclick="exportStudentListToExcel()" class="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-lg text-sm font-medium transition-all">📊 Exportar</button>
              <button onclick="openAssignRoomModal()" class="bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2 rounded-lg text-sm font-medium transition-all">🏫 Atribuir</button>
              ${isSteam ? `
                <button onclick="openAdminProjectsModal()" class="bg-purple-600 hover:bg-purple-500 text-white px-4 py-2 rounded-lg text-sm transition-all shadow-lg">⚙️ Projetos</button>
                <button onclick="openAddModal()" class="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-lg text-sm transition-all">➕ Aluno</button>
              ` : ''}
            </div>
          </div>
          <div id="student-list" class="w-full overflow-x-auto custom-scrollbar"></div>
        </div>
      </div>
    </div>
    ${renderModals()}`;

  updateFilterOptions('management');
  applyFilters();
}

function renderFilterSelects(context) {
  const prefix = context === 'management' ? 'filter' : 'attendance-filter';
  return `
    <div>
      <label class="block text-slate-400 text-xs mb-1">Sede</label>
      <select id="${prefix}-sede" onchange="apply${context === 'management' ? '' : 'Attendance'}Filters()" class="w-full p-2 rounded bg-slate-900 text-white border border-slate-600"><option value="todos">Todas</option></select>
    </div>
    <div>
      <label class="block text-slate-400 text-xs mb-1">Série</label>
      <select id="${prefix}-serie" onchange="apply${context === 'management' ? '' : 'Attendance'}Filters()" class="w-full p-2 rounded bg-slate-900 text-white border border-slate-600"><option value="todos">Todas</option></select>
    </div>
    <div>
      <label class="block text-slate-400 text-xs mb-1">Turma</label>
      <select id="${prefix}-turno" onchange="apply${context === 'management' ? '' : 'Attendance'}Filters()" class="w-full p-2 rounded bg-slate-900 text-white border border-slate-600"><option value="todos">Todas</option></select>
    </div>
    ${context === 'management' ? `
    <div>
      <label class="block text-slate-400 text-xs mb-1">Lado</label>
      <select id="filter-parte-sala" onchange="applyFilters()" class="w-full p-2 rounded bg-slate-900 text-white border border-slate-600">
        <option value="todos">Todos</option><option value="A">Lado A</option><option value="B">Lado B</option><option value="nao-atribuido">Não Atribuído</option>
      </select>
    </div>` : ''}`;
}

function renderModals() {
  return `
    <!-- Modal Adicionar/Editar Aluno -->
    <div id="student-modal" class="hidden fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
      <div class="bg-slate-800 p-8 rounded-2xl w-full max-w-2xl border border-slate-600 text-white">
        <h3 id="modal-title" class="text-2xl font-bold mb-6">Adicionar Aluno</h3>
        <form id="student-form" onsubmit="handleStudentSubmit(event)" class="grid grid-cols-2 gap-4">
          <div class="col-span-2"><label class="text-xs">Nome Completo</label><input id="m-nome" class="w-full p-2 bg-slate-900 rounded border border-slate-600" required></div>
          <div class="col-span-2 sm:col-span-1"><label class="text-xs">RA</label><input id="m-ra" class="w-full p-2 bg-slate-900 rounded border border-slate-600" required></div>
          <div><label class="text-xs">Sede</label><select id="m-sede" class="w-full p-2 bg-slate-900 rounded border border-slate-600" required></select></div>
          <div><label class="text-xs">Série</label><select id="m-serie" class="w-full p-2 bg-slate-900 rounded border border-slate-600" required></select></div>
          <div><label class="text-xs">Turma</label><select id="m-turma" class="w-full p-2 bg-slate-900 rounded border border-slate-600" required></select></div>
          <div><label class="text-xs">Lado (A/B)</label><select id="m-parte" class="w-full p-2 bg-slate-900 rounded border border-slate-600"><option value="">Nenhum</option><option value="A">A</option><option value="B">B</option></select></div>
          <div><label class="text-xs">Grupo</label><input id="m-grupo" type="number" class="w-full p-2 bg-slate-900 rounded border border-slate-600"></div>
          <div class="col-span-2 flex gap-2 mt-4">
            <button type="submit" class="flex-1 bg-blue-600 hover:bg-blue-500 py-3 rounded-lg font-bold transition-all">SALVAR</button>
            <button type="button" onclick="closeStudentModal()" class="flex-1 bg-slate-700 hover:bg-slate-600 py-3 rounded-lg transition-all">CANCELAR</button>
          </div>
        </form>
      </div>
    </div>

    <!-- Modal Atribuição em Massa -->
    <div id="assign-room-modal" class="hidden fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80">
      <div class="bg-slate-800 p-6 rounded-2xl w-full max-w-4xl border border-slate-600 max-h-[90vh] overflow-y-auto">
        <h3 class="text-white text-2xl font-bold mb-4">🏫 Atribuição em Massa</h3>
        <div id="assign-list" class="space-y-2 mb-6 max-h-60 overflow-y-auto p-2 bg-slate-900 rounded custom-scrollbar"></div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-700/30 p-4 rounded-xl">
          <div>
            <p class="text-white text-sm mb-2">Definir Lado:</p>
            <div class="flex gap-2">
              <button onclick="massAssign('parte_sala', 'A')" class="flex-1 bg-blue-600 hover:bg-blue-500 text-white py-2 rounded transition-all">Lado A</button>
              <button onclick="massAssign('parte_sala', 'B')" class="flex-1 bg-blue-600 hover:bg-blue-500 text-white py-2 rounded transition-all">Lado B</button>
            </div>
          </div>
          <div>
            <p class="text-white text-sm mb-2">Definir Grupo:</p>
            <div class="flex gap-2">
              <input id="mass-group-val" type="number" class="w-20 p-2 bg-slate-900 text-white rounded" placeholder="Ex: 1">
              <button onclick="massAssign('grupo', document.getElementById('mass-group-val').value)" class="flex-1 bg-green-600 hover:bg-green-500 text-white py-2 rounded transition-all">Atribuir Grupo</button>
            </div>
          </div>
        </div>
        <button onclick="closeAssignRoomModal()" class="mt-6 w-full py-2 bg-slate-600 hover:bg-slate-500 text-white rounded-lg transition-all">Fechar</button>
      </div>
    </div>

    <!-- Modal Configuração de Projetos -->
    <div id="admin-projects-modal" class="hidden fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div class="bg-slate-800 p-6 rounded-2xl w-full max-w-5xl border border-slate-600 flex flex-col h-[85vh]">
        <div class="flex justify-between items-center mb-4">
          <h3 class="text-white text-2xl font-bold">⚙️ Configuração de Projetos (<span class="uppercase text-blue-400" id="admin-proj-lab"></span>)</h3>
          <button onclick="closeAdminProjectsModal()" class="text-slate-400 hover:text-white text-2xl font-bold">✕</button>
        </div>
        <div class="flex-1 grid grid-cols-1 md:grid-cols-2 gap-6 overflow-hidden">
          <div class="flex flex-col bg-slate-900 rounded-xl border border-slate-700 p-4 overflow-y-auto custom-scrollbar">
            <h4 class="text-white font-bold mb-4 uppercase text-[10px] tracking-widest text-slate-400">1. Cadastrar Projetos</h4>
            <div class="flex flex-col gap-2 mb-4">
              <select id="new-project-serie" class="w-full p-3 bg-slate-800 border border-slate-600 rounded-lg text-white text-sm outline-none focus:border-blue-500">
                <option value="">Selecione a Série...</option>
              </select>
              <div class="flex gap-2">
                <input type="text" id="new-project-name" placeholder="Ex: Carrinho Motorizado..." class="flex-1 p-3 bg-slate-800 border border-slate-600 rounded-lg text-white text-sm outline-none focus:border-blue-500">
                <button onclick="saveProject()" class="bg-blue-600 hover:bg-blue-500 text-white px-5 rounded-lg font-bold shadow-lg transition-all">+</button>
              </div>
            </div>
            <div id="admin-project-list" class="space-y-2"></div>
          </div>

          <div class="flex flex-col bg-slate-900 rounded-xl border border-slate-700 p-4 overflow-y-auto custom-scrollbar relative">
            <h4 class="text-white font-bold mb-4 uppercase text-[10px] tracking-widest text-slate-400">2. Etapas do Projeto Selecionado</h4>
            <div id="stage-empty-state" class="absolute inset-0 flex items-center justify-center bg-slate-900/90 z-10">
              <p class="text-slate-500 text-sm italic text-center px-8">Selecione um projeto na lista ao lado para editar suas etapas de construção.</p>
            </div>
            <div id="stage-creation-area" class="flex-1 flex flex-col">
              <p id="selected-project-title" class="text-emerald-400 font-bold mb-4 text-sm truncate"></p>
              <div class="flex gap-2 mb-4">
                <input type="number" id="new-stage-order" placeholder="Nº" min="1" class="w-16 p-3 bg-slate-800 border border-slate-600 rounded-lg text-white text-sm text-center outline-none focus:border-emerald-500">
                <input type="text" id="new-stage-name" placeholder="Ex: Ideação, Montagem..." class="flex-1 p-3 bg-slate-800 border border-slate-600 rounded-lg text-white text-sm outline-none focus:border-emerald-500">
                <button onclick="saveStage()" class="bg-emerald-600 hover:bg-emerald-500 text-white px-5 rounded-lg font-bold shadow-lg transition-all">+</button>
              </div>
              <div id="admin-stage-list" class="space-y-2 overflow-y-auto custom-scrollbar pr-2 pb-10"></div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Modal Gestão de Calendário -->
    <div id="calendar-management-modal" class="hidden fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div class="bg-slate-800 p-4 sm:p-6 rounded-2xl w-full max-w-5xl border border-slate-600 flex flex-col h-[90vh] sm:h-[85vh]">
        <div class="flex justify-between items-center mb-4 border-b border-slate-700 pb-4 shrink-0">
          <h3 class="text-white text-xl sm:text-2xl font-bold flex items-center gap-2">📅 Gestão de Calendário <span class="text-[10px] bg-slate-700 text-slate-300 px-2 py-1 rounded uppercase tracking-widest ml-2">${getLabLabel()}</span></h3>
          <button onclick="closeCalendarManagementModal()" class="text-slate-400 hover:text-white text-2xl font-bold">✕</button>
        </div>

        <div class="flex flex-wrap gap-2 mb-4 sm:mb-6 border-b border-slate-700 pb-2 shrink-0">
          <button onclick="switchCalendarTab('diario')" id="tab-btn-diario" class="px-4 py-2 text-xs sm:text-sm font-bold rounded-t-lg bg-amber-600 text-white transition-colors">📝 Lançar Aula</button>
          <button onclick="switchCalendarTab('horarios')" id="tab-btn-horarios" class="px-4 py-2 text-xs sm:text-sm font-bold rounded-t-lg bg-slate-700 text-slate-400 hover:text-white transition-colors">⏰ Horários Fixos</button>
          <button onclick="switchCalendarTab('eventos')" id="tab-btn-eventos" class="px-4 py-2 text-xs sm:text-sm font-bold rounded-t-lg bg-slate-700 text-slate-400 hover:text-white transition-colors">🛑 Feriados e Eventos</button>
        </div>

        <div id="tab-content-diario" class="flex-1 flex flex-col overflow-y-auto custom-scrollbar pr-2 pb-2">
          <div class="grid grid-cols-1 md:grid-cols-4 gap-4 mb-4 bg-slate-900 p-4 rounded-xl border border-slate-700 shrink-0">
            <div><label class="text-xs text-slate-400 font-bold block mb-1">Data da Aula</label><input type="date" id="cal-dia-aula" class="w-full p-2 bg-slate-800 border border-slate-600 rounded text-white text-sm" onchange="calcularPrevisaoTurma()"></div>
            <div><label class="text-xs text-slate-400 font-bold block mb-1">Sede</label><select id="cal-dia-sede" onchange="updateCalSeries('diario')" class="w-full p-2 bg-slate-800 border border-slate-600 rounded text-white text-sm"></select></div>
            <div><label class="text-xs text-slate-400 font-bold block mb-1">Série</label><select id="cal-dia-serie" onchange="updateCalTurmas('diario')" class="w-full p-2 bg-slate-800 border border-slate-600 rounded text-white text-sm"></select></div>
            <div><label class="text-xs text-slate-400 font-bold block mb-1">Turma</label><select id="cal-dia-turma" onchange="calcularPrevisaoTurma()" class="w-full p-2 bg-slate-800 border border-slate-600 rounded text-white text-sm"></select></div>
          </div>

          <div id="painel-previsao-aula" class="flex-1 min-h-[260px] bg-slate-900 rounded-xl border border-slate-700 p-4 sm:p-6 flex flex-col items-center justify-center text-center">
            <p class="text-slate-500 italic">Selecione a Data, Sede, Série e Turma para carregar a projeção.</p>
          </div>
        </div>

        <div id="tab-content-horarios" class="hidden flex-1 flex flex-col overflow-hidden">
          <div class="flex flex-wrap gap-2 mb-4 bg-slate-900 p-4 rounded-xl border border-slate-700 shrink-0">
            <select id="cal-horario-sede" onchange="updateCalSeries('horario')" class="flex-1 min-w-[140px] p-2 bg-slate-800 border border-slate-600 rounded text-white text-sm"><option value="">Sede...</option></select>
            <select id="cal-horario-serie" onchange="updateCalTurmas('horario')" class="flex-1 min-w-[140px] p-2 bg-slate-800 border border-slate-600 rounded text-white text-sm"><option value="">Série...</option></select>
            <select id="cal-horario-turma" class="flex-1 min-w-[140px] p-2 bg-slate-800 border border-slate-600 rounded text-white text-sm"><option value="">Turma...</option></select>
            <select id="cal-horario-dia" class="flex-1 min-w-[150px] p-2 bg-slate-800 border border-slate-600 rounded text-white text-sm">
              <option value="">Dia da Semana...</option>
              <option value="1">Segunda-feira</option>
              <option value="2">Terça-feira</option>
              <option value="3">Quarta-feira</option>
              <option value="4">Quinta-feira</option>
              <option value="5">Sexta-feira</option>
            </select>
            <button onclick="saveHorarioFixo()" class="bg-blue-600 text-white px-4 py-2 rounded font-bold hover:bg-blue-500 transition-all">Salvar Horário</button>
          </div>
          <div id="lista-horarios-fixos" class="flex-1 overflow-y-auto custom-scrollbar space-y-2 pb-10 pr-1"></div>
        </div>

        <div id="tab-content-eventos" class="hidden flex-1 flex flex-col overflow-hidden">
          <div class="grid grid-cols-2 md:grid-cols-6 gap-2 mb-4 bg-slate-900 p-4 rounded-xl border border-slate-700 items-end shrink-0">
            <div class="col-span-2 md:col-span-1"><label class="text-xs text-slate-400 font-bold block mb-1">Tipo</label><select id="cal-ev-tipo" class="w-full p-2 bg-slate-800 border border-slate-600 rounded text-white text-sm"><option value="feriado">Feriado</option><option value="provas">Semana de Provas</option><option value="ferias">Férias</option><option value="outros">Outros Bloqueios</option></select></div>
            <div class="col-span-2 md:col-span-2"><label class="text-xs text-slate-400 font-bold block mb-1">Título</label><input type="text" id="cal-ev-titulo" placeholder="Ex: Provas Bimestrais..." class="w-full p-2 bg-slate-800 border border-slate-600 rounded text-white text-sm"></div>
            <div><label class="text-xs text-slate-400 font-bold block mb-1">Sede</label><select id="cal-ev-sede" onchange="updateCalEventSeries()" class="w-full p-2 bg-slate-800 border border-slate-600 rounded text-white text-sm"><option value="todos">Todas</option></select></div>
            <div><label class="text-xs text-slate-400 font-bold block mb-1">Série</label><select id="cal-ev-serie" onchange="updateCalEventTurmas()" class="w-full p-2 bg-slate-800 border border-slate-600 rounded text-white text-sm"><option value="todos">Todas</option></select></div>
            <div><label class="text-xs text-slate-400 font-bold block mb-1">Turma</label><select id="cal-ev-turma" class="w-full p-2 bg-slate-800 border border-slate-600 rounded text-white text-sm"><option value="todos">Todas</option></select></div>
            <div class="col-span-2 md:col-span-1"><label class="text-xs text-slate-400 font-bold block mb-1">Início</label><input type="date" id="cal-ev-inicio" class="w-full p-2 bg-slate-800 border border-slate-600 rounded text-white text-sm"></div>
            <div class="col-span-2 md:col-span-1"><label class="text-xs text-slate-400 font-bold block mb-1">Fim</label><input type="date" id="cal-ev-fim" class="w-full p-2 bg-slate-800 border border-slate-600 rounded text-white text-sm"></div>
            <button onclick="saveEventoGlobal()" class="col-span-2 md:col-span-6 bg-amber-600 text-white py-2 rounded font-bold hover:bg-amber-500 mt-2 transition-all">Gravar Evento / Bloqueio</button>
          </div>
          <div id="lista-eventos-globais" class="flex-1 overflow-y-auto custom-scrollbar space-y-2 pb-10 pr-1"></div>
        </div>
      </div>
    </div>
  `;
}

function applyFilters() {
  visibleStudentsLimit = 100;

  const sede = document.getElementById('filter-sede')?.value || 'todos';
  const serie = document.getElementById('filter-serie')?.value || 'todos';
  const turma = document.getElementById('filter-turno')?.value || 'todos';
  const parte = document.getElementById('filter-parte-sala')?.value || 'todos';
  const search = document.getElementById('search-nome')?.value.toLowerCase() || '';

  updateFilterOptions('management', { sede, serie, turma });

  filteredStudents = allStudents.filter(s => {
    const mSede = sede === 'todos' || s.sede === sede;
    const mSerie = serie === 'todos' || s.serie === serie;
    const mTurma = turma === 'todos' || s.nome_turma === turma;
    const mSearch = s.nome_aluno.toLowerCase().includes(search);
    const assign = getStudentAssignment(s.ra);

    let mParte = true;
    if (parte === 'nao-atribuido') mParte = !assign.lado;
    else if (parte !== 'todos') mParte = assign.lado === parte;

    return mSede && mSerie && mTurma && mSearch && mParte;
  });

  renderStudentList();
}

function updateFilterOptions(ctx, currentFilters = {}) {
  const prefix = ctx === 'management' ? 'filter' : 'attendance-filter';
  let baseParaDropdowns = allStudents;

  if (currentFilters.sede && currentFilters.sede !== 'todos') {
    baseParaDropdowns = baseParaDropdowns.filter(s => s.sede === currentFilters.sede);
  }
  if (currentFilters.serie && currentFilters.serie !== 'todos') {
    baseParaDropdowns = baseParaDropdowns.filter(s => s.serie === currentFilters.serie);
  }

  const sedes = [...new Set(allStudents.map(s => s.sede))].filter(Boolean).sort();
  const series = [...new Set(baseParaDropdowns.map(s => s.serie))].filter(Boolean).sort();
  const turmas = [...new Set(baseParaDropdowns.map(s => s.nome_turma))].filter(Boolean).sort();

  const populate = (id, list, selectedValue) => {
    const el = document.getElementById(prefix + id);
    if (el) {
      const previousValue = selectedValue || el.value;
      el.innerHTML = '<option value="todos">Todas</option>' +
        list.map(x => `<option value="${x}">${x}</option>`).join('');

      if (list.includes(previousValue)) el.value = previousValue;
      else el.value = 'todos';
    }
  };

  populate('-sede', sedes, currentFilters.sede);
  populate('-serie', series, currentFilters.serie);
  populate('-turno', turmas, currentFilters.turma);
}

function clearFilters() {
  const sede = document.getElementById('filter-sede');
  const serie = document.getElementById('filter-serie');
  const turno = document.getElementById('filter-turno');
  const parte = document.getElementById('filter-parte-sala');
  const busca = document.getElementById('search-nome');

  if (sede) sede.value = 'todos';
  if (serie) serie.value = 'todos';
  if (turno) turno.value = 'todos';
  if (parte) parte.value = 'todos';
  if (busca) busca.value = '';

  updateFilterOptions('management', { sede: 'todos', serie: 'todos', turma: 'todos' });
  applyFilters();
  showToast("Filtros limpos", "success");
}

function loadMoreStudents() {
  visibleStudentsLimit += 100;
  renderStudentList();
}

function renderStudentList() {
  const cont = document.getElementById('student-list');
  const count = document.getElementById('student-count');
  if (!cont || !count) return;

  count.innerText = filteredStudents.length;

  const sorted = [...filteredStudents].sort((a, b) => a.nome_aluno.localeCompare(b.nome_aluno));
  const visible = sorted.slice(0, visibleStudentsLimit);
  const remaining = sorted.length - visible.length;

  cont.innerHTML = `
    <table class="w-full text-white">
      <thead class="bg-slate-900/50">
        <tr>
          <th class="p-3 text-left w-12">#</th>
          <th class="p-3 text-left">Nome</th>
          <th class="p-3 text-left">Turma</th>
          <th class="p-3 text-left">Lado/G (${getLabLabel()})</th>
          <th class="p-3 text-center">Ações</th>
        </tr>
      </thead>
      <tbody>
        ${visible.map((s, index) => {
          const assign = getStudentAssignment(s.ra);
          return `
            <tr class="border-b border-slate-700 hover:bg-slate-700/30">
              <td class="p-3 text-slate-500 font-mono text-sm">${index + 1}</td>
              <td class="p-3">
                <p class="font-medium">${escapeHtml(s.nome_aluno)}</p>
                <p class="text-[10px] text-slate-500 uppercase">${escapeHtml(s.sede)}</p>
              </td>
              <td class="p-3 text-sm">${escapeHtml(s.nome_turma)}</td>
              <td class="p-3 text-sm">
                <span class="px-2 py-1 rounded ${assign.lado ? 'bg-blue-900/40 text-blue-400' : 'text-slate-600'}">
                  ${escapeHtml(assign.lado || '-')}
                </span>
                <span class="ml-1 font-bold ${assign.grupo ? 'text-emerald-400' : 'text-slate-600'}">
                  ${assign.grupo ? 'G' + escapeHtml(assign.grupo) : ''}
                </span>
              </td>
              <td class="p-3 text-center">
                <button data-action="edit-student" data-ra="${escapeHtml(s.ra)}" title="Editar" class="text-blue-400 hover:text-blue-300 mr-3 transition-colors">✏️</button>
                ${currentLab === 'steam'
                  ? `<button data-action="delete-student" data-id="${escapeHtml(s.id)}" title="Excluir" class="text-red-400 hover:text-red-300 transition-colors">🗑️</button>`
                  : '<span title="Apenas Admin STEAM pode excluir" class="opacity-20 grayscale cursor-not-allowed">🗑️</span>'}
              </td>
            </tr>`;
        }).join('')}
      </tbody>
    </table>
    ${remaining > 0 ? `
      <div class="text-center mt-4">
        <button onclick="loadMoreStudents()" class="bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold px-6 py-3 rounded-lg transition-all">
          Carregar mais alunos (${remaining} restantes)
        </button>
      </div>` : ''}`;
}

function populateModalDropdowns(studentData = null) {
  const sedes = [...new Set(allStudents.map(s => s.sede))].filter(Boolean).sort();
  const series = [...new Set(allStudents.map(s => s.serie))].filter(Boolean).sort();
  const turmas = [...new Set(allStudents.map(s => s.nome_turma))].filter(Boolean).sort();

  const fill = (id, list, selected) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.innerHTML = list.map(x => `<option value="${escapeHtml(x)}">${escapeHtml(x)}</option>`).join('');
    if (selected) el.value = selected;
  };

  fill('m-sede', sedes, studentData?.sede);
  fill('m-serie', series, studentData?.serie);
  fill('m-turma', turmas, studentData?.nome_turma);
}

function openEditModal(ra) {
  const s = allStudents.find(x => String(x.ra) === String(ra));
  if (!s) return showToast("Aluno não encontrado", "error");

  const assign = getStudentAssignment(ra);

  document.getElementById('modal-title').innerText = `Editar Aluno (${getLabLabel()})`;
  populateModalDropdowns(s);

  document.getElementById('m-nome').value = s.nome_aluno;
  document.getElementById('m-ra').value = s.ra;
  document.getElementById('m-parte').value = assign.lado || '';
  document.getElementById('m-grupo').value = assign.grupo || '';

  const isCiencias = currentLab === 'ciencias';
  const camposFixos = ['m-nome', 'm-ra', 'm-sede', 'm-serie', 'm-turma'];
  camposFixos.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.disabled = isCiencias;
      if (isCiencias) el.classList.add('opacity-50', 'cursor-not-allowed', 'bg-slate-800');
      else el.classList.remove('opacity-50', 'cursor-not-allowed', 'bg-slate-800');
    }
  });

  ['m-parte', 'm-grupo'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.disabled = false;
      el.classList.remove('opacity-50', 'cursor-not-allowed', 'bg-slate-800');
    }
  });

  document.getElementById('student-modal').classList.remove('hidden');
}

function openAddModal() {
  document.getElementById('modal-title').innerText = "Adicionar Aluno";
  document.getElementById('student-form').reset();
  ['m-nome', 'm-ra', 'm-sede', 'm-serie', 'm-turma', 'm-parte', 'm-grupo'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.disabled = false;
      el.classList.remove('opacity-50', 'cursor-not-allowed', 'bg-slate-800');
    }
  });
  populateModalDropdowns();
  document.getElementById('student-modal').classList.remove('hidden');
}

function closeStudentModal() {
  document.getElementById('student-modal').classList.add('hidden');
}

async function handleStudentSubmit(e) {
  e.preventDefault();
  const ra = document.getElementById('m-ra').value.trim();

  try {
    if (currentLab === 'steam') {
      const { error: errStudent } = await _supabase
        .from('students')
        .upsert({
          nome_aluno: document.getElementById('m-nome').value,
          ra: ra,
          sede: document.getElementById('m-sede').value,
          serie: document.getElementById('m-serie').value,
          nome_turma: document.getElementById('m-turma').value
        }, { onConflict: 'ra' });

      if (errStudent) throw errStudent;
    }

    const { error: errAssign } = await _supabase
      .from('lab_assignments')
      .upsert({
        ra_aluno: ra,
        disciplina: currentLab,
        lado: document.getElementById('m-parte').value || null,
        grupo: document.getElementById('m-grupo').value ? parseInt(document.getElementById('m-grupo').value) : null
      }, { onConflict: 'ra_aluno,disciplina' });

    if (errAssign) throw errAssign;

    showToast("✅ Alterações salvas!", "success");
    closeStudentModal();
    await refreshData();
  } catch (err) {
    console.error(err);
    showToast("Erro ao salvar informações", "error");
  }
}

async function deleteStudent(id) {
  if (!confirm("Tem certeza que deseja excluir este aluno?")) return;

  const { error } = await _supabase.from('students').delete().eq('id', id);
  if (error) {
    showToast("Erro ao excluir", "error");
  } else {
    showToast("Aluno removido", "success");
    await refreshData();
  }
}

function quickSelect(status) {
  const checkboxes = document.querySelectorAll('.student-checkbox');
  checkboxes.forEach(cb => {
    cb.checked = status;
    const ra = cb.getAttribute('data-ra');
    if (status) selectedStudentsForAssign.add(ra);
    else selectedStudentsForAssign.delete(ra);
  });
}

function quickSelectHalf() {
  quickSelect(false);
  const checkboxes = document.querySelectorAll('.student-checkbox');
  const half = Math.ceil(checkboxes.length / 2);

  for (let i = 0; i < half; i++) {
    checkboxes[i].checked = true;
    const ra = checkboxes[i].getAttribute('data-ra');
    selectedStudentsForAssign.add(ra);
  }
}

function openAssignRoomModal() {
  const listCont = document.getElementById('assign-list');
  if (!listCont) return;

  selectedStudentsForAssign.clear();

  if (filteredStudents.length === 0) {
    listCont.innerHTML = `<p class="text-slate-500 text-center py-4 italic">Nenhum aluno filtrado na tela para atribuir.</p>`;
  } else {
    const sortedList = [...filteredStudents].sort((a, b) => a.nome_aluno.localeCompare(b.nome_aluno));

    listCont.innerHTML = `
      <div class="flex flex-wrap gap-2 mb-4 sticky top-0 bg-slate-900 p-2 rounded-lg z-10 border border-slate-700 shadow-md">
        <button onclick="quickSelect(true)" class="flex-1 bg-slate-700 hover:bg-slate-600 text-white py-1.5 px-2 rounded text-[10px] font-black uppercase tracking-wider">✅ Todos</button>
        <button onclick="quickSelectHalf()" class="flex-1 bg-slate-700 hover:bg-slate-600 text-white py-1.5 px-2 rounded text-[10px] font-black uppercase tracking-wider">🌓 Metade</button>
        <button onclick="quickSelect(false)" class="flex-1 bg-red-900/30 text-red-400 py-1.5 px-2 rounded text-[10px] font-black uppercase tracking-wider border border-red-900/50">❌ Limpar</button>
      </div>
      <div id="check-list-container" class="space-y-1">
        ${sortedList.map(s => {
          const assign = getStudentAssignment(s.ra);
          const hasData = assign.lado || assign.grupo;

          return `
            <div class="flex items-center gap-3 p-2 border-b border-slate-700/50 hover:bg-slate-700/30 transition-all">
              <input type="checkbox"
                class="student-checkbox w-4 h-4 cursor-pointer accent-blue-500"
                data-ra="${escapeHtml(s.ra)}">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between flex-1 gap-1">
                <div class="flex flex-col">
                  <span class="text-white text-sm font-medium leading-tight">${escapeHtml(s.nome_aluno)}</span>
                  <span class="text-slate-500 text-[9px] uppercase tracking-tighter">${escapeHtml(s.nome_turma)} | RA: ${escapeHtml(s.ra)}</span>
                </div>
                <div class="flex items-center">
                  <span class="text-[10px] px-2 py-0.5 rounded font-bold ${hasData ? 'bg-blue-900/40 text-blue-400 border border-blue-800/30' : 'text-slate-600 italic'}">
                    ${hasData ? `${escapeHtml(assign.lado || '-')}${assign.grupo ? ' / G' + escapeHtml(assign.grupo) : ''}` : 'sem grupo'}
                  </span>
                </div>
              </div>
            </div>`;
        }).join('')}
      </div>`;
  }

  document.getElementById('assign-room-modal').classList.remove('hidden');
}

function closeAssignRoomModal() {
  document.getElementById('assign-room-modal').classList.add('hidden');
}

async function massAssign(field, value) {
  if (selectedStudentsForAssign.size === 0) return alert("Selecione alunos!");
  if (!value && field === 'grupo') return alert("Insira um grupo!");

  showLoading("Gravando alterações...");

  try {
    const payloads = Array.from(selectedStudentsForAssign).map(raSelecionado => {
      const s = allStudents.find(x => String(x.ra).trim() === String(raSelecionado).trim());
      if (!s) return null;

      const currentAssign = getStudentAssignment(s.ra);

      return {
        ra_aluno: String(s.ra).trim(),
        disciplina: currentLab,
        lado: field === 'parte_sala' ? value : currentAssign.lado,
        grupo: field === 'grupo' ? (value ? parseInt(value) : null) : currentAssign.grupo
      };
    }).filter(p => p !== null);

    if (payloads.length === 0) {
      alert("❌ Erro grave: Nenhum aluno válido foi encontrado para envio.");
      return;
    }

    const { error } = await _supabase
      .from('lab_assignments')
      .upsert(payloads, { onConflict: 'ra_aluno,disciplina' })
      .select();

    if (error) throw error;

    showToast("✅ Salvo no banco!", "success");
    selectedStudentsForAssign.clear();
    closeAssignRoomModal();
    await refreshData();
  } catch (err) {
    console.error("Erro na atribuição:", err);
    alert("Erro ao salvar: " + err.message);
  } finally {
    hideLoading();
  }
}

function toggleUploadCard() {
  isUploadCardVisible = !isUploadCardVisible;
  const content = document.getElementById('upload-content');
  const icon = document.getElementById('upload-icon');
  const badge = document.getElementById('upload-status-badge');

  if (isUploadCardVisible) {
    content.classList.remove('hidden');
    icon.style.transform = 'rotate(180deg)';
    badge.innerText = 'Ativo';
    badge.classList.replace('bg-slate-700', 'bg-blue-600');
    badge.classList.replace('text-slate-400', 'text-white');
  } else {
    content.classList.add('hidden');
    icon.style.transform = 'rotate(0deg)';
    badge.innerText = 'Oculto';
    badge.classList.replace('bg-blue-600', 'bg-slate-700');
    badge.classList.replace('text-white', 'text-slate-400');
  }
}

async function toggleFetecSystem(active) {
  const valorAnterior = isFetecActive;
  showLoading(active ? "Ativando módulo FETEC..." : "Desativando módulo FETEC...");

  try {
    const { error } = await _supabase
      .from('configuracoes_sistema')
      .upsert(
        {
          chave: 'fetec_ativo',
          ativo: Boolean(active),
          atualizado_em: new Date().toISOString()
        },
        { onConflict: 'chave' }
      );

    if (error) throw error;

    isFetecActive = Boolean(active);
    showToast(
      isFetecActive
        ? "Módulo FETEC ativado para todos os dispositivos!"
        : "Módulo FETEC desativado para todos os dispositivos!",
      "info"
    );
  } catch (err) {
    console.error("Erro ao salvar status FETEC:", err);
    isFetecActive = valorAnterior;
    showToast("Erro ao atualizar status da FETEC no banco.", "error");
  } finally {
    hideLoading();
    renderManagementScreen();
  }
}

async function handleExcelUpload() {
  const file = document.getElementById('excel-upload').files[0];
  if (!file) return showToast("Selecione um arquivo!", "error");

  const btn = document.getElementById('upload-btn');
  const prog = document.getElementById('import-progress');
  const fill = document.getElementById('progress-fill');
  const txt = document.getElementById('progress-text');

  btn.disabled = true;
  prog.classList.remove('hidden');

  const reader = new FileReader();
  reader.onload = async (e) => {
    const data = new Uint8Array(e.target.result);
    const workbook = XLSX.read(data, { type: 'array' });
    const jsonData = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]]);

    for (let i = 0; i < jsonData.length; i++) {
      const row = jsonData[i];
      const student = {
        sede: String(row.SEDE || ''),
        serie: String(row.SERIE || ''),
        turno: String(row.TURNO || ''),
        curso: String(row.CURSO || ''),
        nome_turma: String(row.NOME_TURMA || ''),
        ra: String(row.RA || ''),
        nome_aluno: String(row.NOME_ALUNO || ''),
        usuario: currentUser
      };

      await _supabase.from('students').upsert(student, { onConflict: 'ra' });

      const pct = Math.round(((i + 1) / jsonData.length) * 100);
      fill.style.width = pct + "%";
      txt.innerText = `Importando: ${i + 1} de ${jsonData.length}`;
    }

    showToast("Sucesso!", "success");
    await refreshData();
    btn.disabled = false;
    prog.classList.add('hidden');
  };
  reader.readAsArrayBuffer(file);
}

// =====================================================================
// 5. TELA DE FREQUÊNCIA
// =====================================================================
function renderAttendanceScreen() {
  const app = document.getElementById('app');
  app.innerHTML = `
    <div class="min-h-full p-4 md:p-8">
      <div class="max-w-7xl mx-auto">
        ${renderNavigationHeader()}

        <div class="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
          <div class="bg-slate-800 p-6 rounded-xl border border-slate-700">
            <h2 class="text-white font-bold mb-4 text-sm">📅 Data da Frequência</h2>
            <div class="flex flex-col gap-2">
              <input type="date"
                id="date-input-picker"
                value="${getLocalDateKey(selectedDate)}"
                onchange="updateDateFromPicker(this.value)"
                class="w-full p-3 bg-blue-600 text-white rounded-lg font-bold text-center outline-none cursor-pointer border-none shadow-lg hover:bg-blue-500 transition-all">
              <p class="text-slate-400 text-[10px] text-center">Clique acima para alterar o dia</p>
            </div>
          </div>
          <div class="lg:col-span-2 bg-slate-800 p-6 rounded-xl border border-slate-700">
            <h2 class="text-white font-bold mb-4">🔍 Filtrar Turma</h2>
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
              ${renderFilterSelects('attendance')}
            </div>
          </div>
        </div>

        <div class="bg-slate-900 p-3 sm:p-4 rounded-xl border border-slate-700 flex justify-between items-center gap-2 mb-4">
          <h2 class="text-white font-bold text-xl">✅ Lista de Frequência (<span id="attendance-count">0</span>)</h2>
          <button onclick="exportAttendanceToExcel()" class="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-lg shadow-lg font-bold transition-all">📊 Exportar</button>
        </div>
        <div id="attendance-list" class="space-y-3"></div>
      </div>
    </div>
    <div id="calendar-popup" class="hidden fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60">
      <div class="calendar-popup bg-white p-6 rounded-2xl">
        <div id="calendar-grid" class="calendar-grid"></div>
        <button onclick="closeCalendarPopup()" class="mt-4 w-full py-2 bg-slate-200 rounded-lg">Fechar</button>
      </div>
    </div>`;

  updateFilterOptions('attendance');
  applyAttendanceFilters();
}

async function updateDateFromPicker(val) {
  if (!val) return;

  const [ano, mes, dia] = val.split('-').map(Number);
  selectedDate = new Date(ano, mes - 1, dia, 12, 0, 0);

  showToast("Carregando data...", "info");
  const dKey = getLocalDateKey(selectedDate);
  const { data: attData } = await _supabase
    .from('attendance')
    .select('*')
    .eq('data_presenca', dKey);
  allAttendances = attData || [];

  applyAttendanceFilters();
}

function applyAttendanceFilters() {
  const s = document.getElementById('attendance-filter-sede')?.value || 'todos';
  const e = document.getElementById('attendance-filter-serie')?.value || 'todos';
  const t = document.getElementById('attendance-filter-turno')?.value || 'todos';
  const dKey = getLocalDateKey(selectedDate);

  updateFilterOptions('attendance', { sede: s, serie: e, turma: t });

  const list = allStudents.filter(x => {
    const mSede = s === 'todos' || x.sede === s;
    const mSerie = e === 'todos' || x.serie === e;
    const mTurma = t === 'todos' || x.nome_turma === t;
    return mSede && mSerie && mTurma;
  });

  const countEl = document.getElementById('attendance-count');
  if (countEl) countEl.innerText = list.length;

  const cont = document.getElementById('attendance-list');
  if (!cont) return;

  if (list.length === 0) {
    cont.innerHTML = `<p class="text-slate-500 text-center py-10">Nenhum aluno encontrado para os filtros selecionados.</p>`;
    return;
  }

  cont.innerHTML = list.sort((a, b) => a.nome_aluno.localeCompare(b.nome_aluno)).map((x, index) => {
    const att = allAttendances.find(a => a.ra === x.ra && a.data_presenca === dKey && a.disciplina === currentLab);
    const present = att ? att.presente : true;
    const assign = getStudentAssignment(x.ra);
    return `
      <div class="bg-slate-900 p-4 rounded-xl border border-slate-700 flex justify-between items-center">
        <div class="flex items-center gap-4">
          <span class="text-slate-600 font-mono font-bold w-6">${index + 1}</span>
          <div>
            <p class="text-white font-bold">${escapeHtml(x.nome_aluno)}</p>
            <p class="text-slate-500 text-xs">${escapeHtml(x.nome_turma)} | Lado: ${escapeHtml(assign.lado || x.parte_sala || '-')}</p>
          </div>
        </div>
        <label class="switch">
          <input type="checkbox" class="presence-checkbox" data-ra="${escapeHtml(x.ra)}" ${present ? 'checked' : ''}>
          <span class="slider"></span>
        </label>
      </div>`;
  }).join('');
}

async function togglePresence(ra, val) {
  const dKey = getLocalDateKey(selectedDate);
  const student = allStudents.find(x => String(x.ra) === String(ra));
  if (!student) return;

  const { error } = await _supabase.from('attendance').upsert({
    ra: ra,
    data_presenca: dKey,
    disciplina: currentLab,
    presente: val,
    nome_aluno: student.nome_aluno,
    nome_turma: student.nome_turma,
    usuario: currentUser
  }, { onConflict: 'ra,data_presenca,disciplina' });

  if (error) {
    showToast("Erro ao salvar presença", "error");
  } else {
    const index = allAttendances.findIndex(a => a.ra === ra && a.data_presenca === dKey && a.disciplina === currentLab);
    if (index !== -1) allAttendances[index].presente = val;
    else allAttendances.push({ ra, data_presenca: dKey, disciplina: currentLab, presente: val });

    showToast(`${val ? 'Presente' : 'Ausente'} em ${getLabLabel()}`, "success");
  }
}

// =====================================================================
// 6. MÓDULO FETEC: AVALIAÇÃO (COM CRITÉRIOS DO 8º ANO DE CIÊNCIAS)
// =====================================================================
function renderEvaluationScreen() {
  currentScreen = 'evaluation';
  const app = document.getElementById('app');

  const themeColor = currentLab === 'steam' ? 'border-blue-500' : 'border-emerald-500';
  const bgColor = currentLab === 'steam' ? 'bg-blue-600' : 'bg-emerald-600';

  app.innerHTML = `
    <div class="min-h-full p-4 md:p-8">
      <div class="max-w-7xl mx-auto">
        ${renderNavigationHeader()}

        <div class="flex bg-slate-900 p-1 rounded-xl border border-slate-700 mb-6 no-print shadow-2xl">
          <button onclick="currentLab='steam'; renderEvaluationScreen();"
            class="flex-1 py-3 rounded-lg text-xs font-black transition-all flex items-center justify-center gap-2 ${currentLab === 'steam' ? 'bg-blue-600 text-white shadow-lg' : 'text-slate-500 hover:text-slate-300'}">
            🛠️ LABORATÓRIO STEAM
          </button>
          <button onclick="currentLab='ciencias'; renderEvaluationScreen();"
            class="flex-1 py-3 rounded-lg text-xs font-black transition-all flex items-center justify-center gap-2 ${currentLab === 'ciencias' ? 'bg-emerald-600 text-white shadow-lg' : 'text-slate-500 hover:text-slate-300'}">
            🧪 LAB. CIÊNCIAS
          </button>
        </div>

        <div class="bg-slate-800 p-6 rounded-xl border ${themeColor} mb-6 space-y-6 shadow-xl transition-colors duration-500">
          <div class="flex flex-col md:flex-row justify-between items-center gap-4 border-b border-slate-700 pb-4">
            <h2 class="text-white font-bold text-xl flex items-center gap-2">
              <span class="${bgColor} w-2 h-6 rounded-full"></span>
              Painel do Avaliador - <span class="uppercase">${getLabLabel()}</span>
            </h2>
            <div class="w-full md:w-72">
              <label class="text-slate-400 text-[10px] uppercase font-bold mb-1 block">Seu Nome (Avaliador)</label>
              <input type="text" id="evaluator-name" list="evaluators-list"
                onchange="saveEvaluatorLocal(this.value); applyEvalList();"
                placeholder="Digite ou selecione..."
                class="w-full p-3 bg-slate-900 border border-slate-700 rounded-lg text-white text-sm focus:border-blue-500 outline-none transition-all">
              <datalist id="evaluators-list"></datalist>
            </div>
          </div>

          <div class="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div>
              <label class="text-slate-400 text-[10px] uppercase font-bold mb-1 block">Sede</label>
              <select id="ev-sede" onchange="updateEvalFilters(); saveEvalFilters();" class="w-full p-2 bg-slate-900 border border-slate-700 rounded-lg text-white text-xs outline-none focus:border-blue-500"></select>
            </div>
            <div>
              <label class="text-slate-400 text-[10px] uppercase font-bold mb-1 block">Série</label>
              <select id="ev-serie" onchange="updateEvalFilters(); saveEvalFilters();" class="w-full p-2 bg-slate-900 border border-slate-700 rounded-lg text-white text-xs outline-none focus:border-blue-500"></select>
            </div>
            <div>
              <label class="text-slate-400 text-[10px] uppercase font-bold mb-1 block">Turma</label>
              <select id="ev-turma" onchange="updateEvalFilters(); saveEvalFilters();" class="w-full p-2 bg-slate-900 border border-slate-700 rounded-lg text-white text-xs outline-none focus:border-blue-500"></select>
            </div>
            <div>
              <label class="text-slate-400 text-[10px] uppercase font-bold mb-1 block">Lado</label>
              <select id="ev-lado" onchange="applyEvalList(); saveEvalFilters();" class="w-full p-2 bg-slate-900 border border-slate-700 rounded-lg text-white text-xs outline-none focus:border-blue-500">
                <option value="todos">Todos</option>
                <option value="A">Lado A</option>
                <option value="B">Lado B</option>
              </select>
            </div>
            <div>
              <label class="text-slate-400 text-[10px] uppercase font-bold mb-1 block">Grupo</label>
              <select id="ev-grupo" onchange="applyEvalList(); saveEvalFilters();" class="w-full p-2 bg-slate-900 border border-slate-700 rounded-lg text-white text-xs outline-none focus:border-blue-500"></select>
            </div>
          </div>
        </div>

        <div id="eval-container" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"></div>
      </div>
    </div>`;

  populateInitialEvalFilters();
  initEvaluatorField();
}

function populateInitialEvalFilters() {
  const sedes = [...new Set(allStudents.map(s => s.sede))].filter(Boolean).sort();
  const series = [...new Set(allStudents.map(s => s.serie))].filter(Boolean).sort();

  document.getElementById('ev-sede').innerHTML = sedes.map(s => `<option value="${s}">${s}</option>`).join('');
  document.getElementById('ev-serie').innerHTML = series.map(s => `<option value="${s}">${s}</option>`).join('');

  const lastFilters = loadPersistentEvalFilters();
  if (lastFilters) {
    if (sedes.includes(lastFilters.sede)) document.getElementById('ev-sede').value = lastFilters.sede;
    if (series.includes(lastFilters.serie)) document.getElementById('ev-serie').value = lastFilters.serie;
  }

  updateEvalFilters();

  if (lastFilters) {
    setTimeout(() => {
      const tSel = document.getElementById('ev-turma');
      if (tSel && Array.from(tSel.options).some(opt => opt.value === lastFilters.turma)) {
        tSel.value = lastFilters.turma;
      }
      const lSel = document.getElementById('ev-lado');
      const gSel = document.getElementById('ev-grupo');
      if (lSel) lSel.value = lastFilters.lado || 'todos';
      if (gSel) gSel.value = lastFilters.grupo || 'todos';
      applyEvalList();
    }, 100);
  }
}

function saveEvaluatorLocal(nome) {
  if (nome) localStorage.setItem('lastEvaluatorName', nome);
}

async function initEvaluatorField() {
  const savedName = localStorage.getItem('lastEvaluatorName');
  const input = document.getElementById('evaluator-name');
  if (savedName && input) input.value = savedName;
  await loadEvaluatorsList();
}

async function loadEvaluatorsList() {
  const { data, error } = await _supabase
    .from('evaluations_fetec')
    .select('nome_professor');

  if (error || !data) return;

  const uniqueNames = [...new Set(data.map(item => item.nome_professor))].filter(Boolean).sort();
  const datalist = document.getElementById('evaluators-list');
  if (datalist) {
    datalist.innerHTML = uniqueNames.map(nome => `<option value="${escapeHtml(nome)}">`).join('');
  }
}

function updateEvalFilters() {
  const s = document.getElementById('ev-sede').value;
  const sr = document.getElementById('ev-serie').value;

  const listaFiltrada = allStudents.filter(x => x.sede === s && x.serie === sr);
  const turmas = [...new Set(listaFiltrada.map(x => x.nome_turma))].filter(Boolean).sort();
  const grupos = [...new Set(listaFiltrada.map(x => getStudentAssignment(x.ra).grupo || x.grupo))]
    .filter(Boolean)
    .sort((a, b) => a - b);

  const selectTurma = document.getElementById('ev-turma');
  const turmaAnterior = selectTurma.value;
  selectTurma.innerHTML = turmas.map(t => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
  if (turmas.includes(turmaAnterior)) selectTurma.value = turmaAnterior;

  document.getElementById('ev-grupo').innerHTML = '<option value="todos">Todos os Grupos</option>' +
    grupos.map(g => `<option value="${escapeHtml(g)}">Grupo ${escapeHtml(g)}</option>`).join('');

  applyEvalList();
}

function saveEvalFilters() {
  const filters = {
    sede: document.getElementById('ev-sede')?.value,
    serie: document.getElementById('ev-serie')?.value,
    turma: document.getElementById('ev-turma')?.value,
    lado: document.getElementById('ev-lado')?.value,
    grupo: document.getElementById('ev-grupo')?.value
  };
  localStorage.setItem(`lastEvalFilters_${currentLab}`, JSON.stringify(filters));
}

function loadPersistentEvalFilters() {
  const saved = localStorage.getItem(`lastEvalFilters_${currentLab}`);
  if (!saved) return null;
  try {
    return JSON.parse(saved);
  } catch (e) {
    return null;
  }
}

function renderEvalCard(titulo, ra, grupo, lado, membros = "", serie = "") {
  const id = ra || `g${grupo}-${lado}`;
  const safeId = escapeHtml(id);
  const isOitavoCiencias = currentLab === 'ciencias' && String(serie).includes('8');

  const criterios = isOitavoCiencias
    ? [
        { id: 'Pontualidade', label: 'Pont./Organização (1)', max: 1 },
        { id: 'Execucao', label: 'Exec. Prática (2)', max: 2 },
        { id: 'Criatividade', label: 'Criatividade (2)', max: 2 },
        { id: 'Cartaz', label: 'Cartaz (2)', max: 2 },
        { id: 'Apresentacao', label: 'Apresentação (3)', max: 3 }
      ]
    : [
        { id: 'Oralidade', label: 'Oralidade (10)', max: 10 },
        { id: 'Postura', label: 'Postura (10)', max: 10 },
        { id: 'Dominio', label: 'Domínio/Transmissão (10)', max: 10 }
      ];

  return `
    <div class="bg-slate-900 p-5 rounded-2xl border border-slate-700 hover:border-emerald-500/50 transition-all shadow-lg relative overflow-hidden" id="card-${safeId}">
      <div class="absolute top-0 right-0 bg-emerald-600/20 px-4 py-2 rounded-bl-2xl border-b border-l border-emerald-500/30">
        <span class="text-[10px] text-emerald-400 font-black uppercase block leading-none">${isOitavoCiencias ? 'Total' : 'Média'}</span>
        <span id="live-media-${safeId}" class="text-xl font-black text-emerald-400 leading-none">0.0</span>
      </div>

      <div class="flex flex-col mb-4 border-b border-slate-800 pb-3 pr-16">
        <div class="flex justify-between items-center">
          <h3 class="text-lg font-bold text-white leading-tight">${escapeHtml(titulo)}</h3>
          <span class="bg-slate-800 text-slate-400 text-[9px] px-2 py-1 rounded font-bold uppercase">${ra ? 'Individual' : 'Coletivo'}</span>
        </div>
        ${membros ? `<p class="text-slate-500 text-[11px] mt-1 italic leading-tight">${escapeHtml(membros)}</p>` : ''}
      </div>

      <div class="space-y-3">
        ${criterios.map(c => `
          <div class="flex justify-between items-center bg-slate-800/40 p-3 rounded-lg border border-slate-700/50">
            <label class="text-slate-300 text-xs font-medium w-1/2">${c.label}</label>
            <input type="number"
              id="nota-${safeId}-${c.id}"
              step="0.1" min="0" max="${c.max}"
              placeholder="0.0"
              oninput="calculateLiveMedia('${safeId}')"
              class="eval-input-${safeId} w-20 bg-slate-950 border border-slate-600 rounded-lg text-center text-emerald-400 font-black text-lg p-2 outline-none focus:border-emerald-500">
          </div>
        `).join('')}
      </div>

      <div class="mt-5 space-y-3">
        <textarea id="obs-${safeId}" placeholder="Observações e feedback pedagógico..."
          class="w-full bg-slate-950 border border-slate-700 rounded-lg p-3 text-white text-xs h-20 outline-none focus:border-blue-500 resize-none"></textarea>

        <div class="flex items-center justify-between bg-slate-800/60 p-3 rounded-xl border border-slate-700">
          <span class="text-white text-xs font-bold">Projeto Apto FETEC?</span>
          <input type="checkbox" id="apto-${safeId}" class="w-5 h-5 accent-emerald-500 cursor-pointer">
        </div>

        <button data-action="save-fetec-eval" data-ra="${escapeHtml(ra ?? '')}" data-grupo="${escapeHtml(grupo ?? '')}" data-lado="${escapeHtml(lado ?? '')}" data-card-id="${safeId}"
          class="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-4 rounded-xl transition-all shadow-lg shadow-emerald-900/20 text-sm uppercase tracking-widest">
          💾 Salvar Avaliação
        </button>
      </div>
    </div>`;
}

function applyEvalList() {
  const sede = document.getElementById('ev-sede')?.value;
  const serie = document.getElementById('ev-serie')?.value;
  const turma = document.getElementById('ev-turma')?.value;
  const lado = document.getElementById('ev-lado')?.value;
  const grupoSel = document.getElementById('ev-grupo')?.value;
  const cont = document.getElementById('eval-container');

  if (!cont) return;
  cont.innerHTML = '';

  if (!sede || !serie || !turma) {
    cont.innerHTML = `
      <div class="col-span-full text-center py-20 bg-slate-900/50 rounded-2xl border border-dashed border-slate-700">
        <p class="text-white font-bold text-lg">Aguardando Filtros</p>
        <p class="text-slate-500 text-sm mt-2">Selecione <b>Sede, Série e Turma</b>.</p>
      </div>`;
    return;
  }

  const listaBase = allStudents.filter(s => s.sede === sede && s.serie === serie && s.nome_turma === turma);

  const listaComVinculo = listaBase.map(aluno => {
    const vinculo = getStudentAssignment(aluno.ra);
    return { ...aluno, currentLado: vinculo.lado, currentGrupo: vinculo.grupo };
  });

  let listaFiltrada = lado === 'todos'
    ? listaComVinculo
    : listaComVinculo.filter(s => s.currentLado === lado);

  if (grupoSel !== 'todos') {
    listaFiltrada = listaFiltrada.filter(s => String(s.currentGrupo) === grupoSel);
  }

  if (listaFiltrada.length === 0) {
    cont.innerHTML = `
      <div class="col-span-full text-center py-20 bg-slate-900/50 rounded-2xl border border-dashed border-slate-700">
        <p class="text-slate-500 italic text-sm">Nenhum aluno/grupo localizado.</p>
      </div>`;
    return;
  }

  if (String(serie).includes("6")) {
    cont.innerHTML = listaFiltrada
      .sort((a, b) => a.nome_aluno.localeCompare(b.nome_aluno))
      .map(aluno => {
        const infoGrupo = aluno.currentGrupo ? `Grupo ${aluno.currentGrupo}` : 'Sem Grupo';
        const labelLado = aluno.currentLado ? `Lado ${aluno.currentLado}` : 'S/L';
        return renderEvalCard(`${aluno.nome_aluno}`, aluno.ra, aluno.currentGrupo, aluno.currentLado, `${labelLado} | ${infoGrupo}`, serie);
      })
      .join('');
  } else {
    const gruposLado = {};

    listaFiltrada.forEach(s => {
      if (!s.currentGrupo || !s.currentLado) return;
      const key = `${s.currentLado}-${s.currentGrupo}`;
      if (!gruposLado[key]) gruposLado[key] = { lado: s.currentLado, grupo: s.currentGrupo, nomes: [] };
      gruposLado[key].nomes.push(s.nome_aluno);
    });

    const chavesOrdenadas = Object.keys(gruposLado).sort();

    if (chavesOrdenadas.length === 0 && currentLab === 'ciencias') {
      cont.innerHTML = `<p class="col-span-full text-center py-10 text-slate-500 italic">Aguardando atribuição de grupos em Ciências...</p>`;
      return;
    }

    cont.innerHTML = chavesOrdenadas.map(k => {
      const g = gruposLado[k];
      const integrantes = g.nomes.sort().join(', ');
      return renderEvalCard(`LADO ${g.lado} - GRUPO ${g.grupo}`, null, g.grupo, g.lado, integrantes, serie);
    }).join('');
  }

  setTimeout(() => {
    loadExistingEvaluations();
  }, 150);
}

async function loadExistingEvaluations() {
  const sede = document.getElementById('ev-sede')?.value;
  const turma = document.getElementById('ev-turma')?.value;
  const prof = document.getElementById('evaluator-name')?.value.trim();

  if (!prof || !sede || !turma) return;

  const { data, error } = await _supabase
    .from('evaluations_fetec')
    .select('*')
    .eq('sede', sede)
    .eq('nome_turma', turma)
    .eq('nome_professor', prof)
    .eq('disciplina', currentLab);

  if (error || !data || data.length === 0) return;

  data.forEach(ev => {
    const id = ev.ra_aluno || `g${ev.grupo}-${ev.lado}`;
    const card = document.getElementById(`card-${id}`);

    if (card) {
      const setVal = (sub, val) => {
        const el = document.getElementById(`nota-${id}-${sub}`);
        if (el) el.value = val ?? '';
      };

      setVal('Oralidade', ev.nota_oralidade);
      setVal('Postura', ev.nota_postura);
      setVal('Dominio', ev.nota_dominio);
      setVal('Pontualidade', ev.nota_pontualidade);
      setVal('Execucao', ev.nota_execucao);
      setVal('Criatividade', ev.nota_criatividade);
      setVal('Cartaz', ev.nota_cartaz);
      setVal('Apresentacao', ev.nota_apresentacao);

      const obsEl = document.getElementById(`obs-${id}`);
      const aptoEl = document.getElementById(`apto-${id}`);
      if (obsEl) obsEl.value = ev.observacao || '';
      if (aptoEl) aptoEl.checked = Boolean(ev.apto_fetec);

      const btn = card.querySelector('button');
      if (btn) {
        btn.innerText = "✅ Atualizar Avaliação";
        btn.classList.replace('bg-emerald-600', 'bg-blue-600');
      }
      card.classList.add('border-blue-500/50');

      calculateLiveMedia(id);
    }
  });
}

function calculateLiveMedia(cardId) {
  const inputs = document.querySelectorAll(`.eval-input-${cardId}`);
  let soma = 0;
  let preenchidos = 0;
  let temErro = false;
  let isOitavoCiencias = false;

  inputs.forEach(input => {
    if (input.id.includes('Pontualidade')) isOitavoCiencias = true;

    const val = parseFloat(input.value.toString().replace(',', '.'));
    const maxVal = parseFloat(input.getAttribute('max')) || 10;

    if (val > maxVal || val < 0) {
      temErro = true;
      input.classList.add('bg-red-900/50', 'border-red-500', 'text-red-200');
    } else {
      input.classList.remove('bg-red-900/50', 'border-red-500', 'text-red-200');
      if (!isNaN(val)) {
        soma += val;
        preenchidos++;
      }
    }
  });

  const display = document.getElementById(`live-media-${cardId}`);
  if (display) {
    if (temErro) {
      display.innerText = "!!";
      display.className = "text-xl font-black text-red-500 animate-bounce";
    } else {
      const media = isOitavoCiencias ? soma : (preenchidos > 0 ? soma / 3 : 0);
      display.innerText = media.toFixed(1);

      const limiteAmarelo = isOitavoCiencias ? 8 : 9;
      if (media >= limiteAmarelo) display.className = "text-xl font-black text-yellow-400 leading-none";
      else if (media < 5 && media > 0) display.className = "text-xl font-black text-red-400 leading-none";
      else display.className = "text-xl font-black text-emerald-400 leading-none";
    }
  }
}

async function saveFetecEval(ra, grupo, ladoCard, cardId) {
  const profInput = document.getElementById('evaluator-name');
  const prof = profInput ? profInput.value.trim() : "";

  if (!prof || prof.length < 3) {
    showToast("⚠️ Digite seu nome completo no topo da página!", "error");
    if (profInput) profInput.focus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }

  const inputs = document.querySelectorAll(`.eval-input-${cardId}`);
  let notaInvalida = false;

  inputs.forEach(i => {
    const v = parseFloat(i.value.toString().replace(',', '.'));
    const maxPermitido = parseFloat(i.getAttribute('max')) || 10;
    if (isNaN(v) || v > maxPermitido || v < 0) notaInvalida = true;
  });

  if (notaInvalida) {
    showToast("⚠️ Notas inválidas! Verifique os limites de cada critério.", "error");
    return;
  }

  const card = document.getElementById(`card-${cardId}`);
  const btn = card.querySelector('button');
  const originalBtnText = btn.innerText;

  btn.disabled = true;
  btn.innerText = "⏳ Sincronizando...";
  card.style.opacity = "0.7";

  const getNotaLimpa = (sub) => {
    const input = document.getElementById(`nota-${cardId}-${sub}`);
    if (!input || !input.value) return 0;
    const valor = parseFloat(input.value.toString().replace(',', '.'));
    return isNaN(valor) ? 0 : valor;
  };

  const sedeAtual = document.getElementById('ev-sede').value;
  const serieAtual = document.getElementById('ev-serie').value;
  const turmaAtual = document.getElementById('ev-turma').value;
  const ladoReal = (ladoCard && ladoCard !== 'null' && ladoCard !== 'undefined') ? ladoCard : null;

  const payload = {
    ra_aluno: (ra && ra !== 'null' && ra !== 'undefined') ? ra : null,
    grupo: (grupo && grupo !== 'null' && grupo !== 'undefined') ? parseInt(grupo) : null,
    lado: ladoReal,
    nome_professor: prof,
    disciplina: currentLab,
    data_eval: getLocalDateKey(),
    nota_oralidade: getNotaLimpa('Oralidade'),
    nota_postura: getNotaLimpa('Postura'),
    nota_dominio: getNotaLimpa('Dominio'),
    nota_pontualidade: getNotaLimpa('Pontualidade'),
    nota_execucao: getNotaLimpa('Execucao'),
    nota_criatividade: getNotaLimpa('Criatividade'),
    nota_cartaz: getNotaLimpa('Cartaz'),
    nota_apresentacao: getNotaLimpa('Apresentacao'),
    nota_clareza: 0,
    nota_transmissao: 0,
    observacao: document.getElementById(`obs-${cardId}`).value,
    apto_fetec: document.getElementById(`apto-${cardId}`).checked,
    sede: sedeAtual,
    serie: serieAtual,
    nome_turma: turmaAtual,
    usuario_sistema: currentUser
  };

  try {
    const { error: dbError } = await _supabase
      .from('evaluations_fetec')
      .upsert([payload], {
        onConflict: 'nome_professor, ra_aluno, grupo, lado, nome_turma, disciplina, sede'
      });

    if (dbError) throw dbError;

    showToast("✅ Avaliação Sincronizada!", "success");

    card.classList.add('border-emerald-500/50');
    card.style.opacity = "1";
    btn.disabled = false;
    btn.innerText = "🔄 Atualizar Nota";
    btn.classList.replace('bg-emerald-600', 'bg-blue-600');

    profInput.readOnly = true;
    profInput.classList.add('bg-slate-800', 'text-slate-400');

    focusNextCard(cardId);
  } catch (error) {
    console.error("Erro Supabase:", error);
    showToast("❌ Erro ao salvar: " + error.message, "error");
    btn.disabled = false;
    btn.innerText = originalBtnText;
    card.style.opacity = "1";
  }
}

function focusNextCard(currentId) {
  const allCards = Array.from(document.querySelectorAll('[id^="card-"]'));
  const currentIndex = allCards.findIndex(card => card.id === `card-${currentId}`);

  if (currentIndex !== -1 && currentIndex < allCards.length - 1) {
    const nextCard = allCards[currentIndex + 1];
    nextCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    nextCard.classList.add('ring-2', 'ring-blue-500', 'ring-offset-2', 'ring-offset-slate-900');

    setTimeout(() => {
      nextCard.classList.remove('ring-2', 'ring-blue-500');
    }, 1000);

    const firstInput = nextCard.querySelector('input[type="number"]');
    if (firstInput) setTimeout(() => firstInput.focus(), 600);
  } else {
    showToast("🎉 Fim da lista de avaliação!", "success");
  }
}

// =====================================================================
// 7. MÓDULO FETEC: RESULTADOS, RANKING E LOG
// =====================================================================
function switchResultsLab(lab) {
  currentLab = lab;
  const btnSteam = document.getElementById('res-tab-steam');
  const btnCiencias = document.getElementById('res-tab-ciencias');
  if (btnSteam && btnCiencias) {
    btnSteam.className = `flex-1 py-2 rounded-lg text-[10px] font-black transition-all ${lab === 'steam' ? 'bg-blue-600 text-white' : 'text-slate-500 hover:text-slate-300'}`;
    btnCiencias.className = `flex-1 py-2 rounded-lg text-[10px] font-black transition-all ${lab === 'ciencias' ? 'bg-emerald-600 text-white' : 'text-slate-500 hover:text-slate-300'}`;
  }
  updateResultFilters();
  generateRanking();
}

async function renderResultsScreen() {
  currentScreen = 'results';
  const app = document.getElementById('app');

  app.innerHTML = `
    <div class="min-h-full p-4 md:p-8">
      <div class="max-w-7xl mx-auto">
        ${renderNavigationHeader()}

        <div class="flex bg-slate-900 p-1 rounded-xl border border-slate-700 mb-6 no-print shadow-lg">
          <button id="res-tab-steam" onclick="switchResultsLab('steam')"
            class="flex-1 py-2 rounded-lg text-[10px] font-black transition-all ${currentLab === 'steam' ? 'bg-blue-600 text-white' : 'text-slate-500 hover:text-slate-300'}">
            RANKING STEAM
          </button>
          <button id="res-tab-ciencias" onclick="switchResultsLab('ciencias')"
            class="flex-1 py-2 rounded-lg text-[10px] font-black transition-all ${currentLab === 'ciencias' ? 'bg-emerald-600 text-white' : 'text-slate-500 hover:text-slate-300'}">
            RANKING CIÊNCIAS
          </button>
        </div>

        <div class="bg-slate-800 p-6 rounded-xl border border-slate-700 mb-6 shadow-xl no-print">
          <div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            <div>
              <label class="text-slate-400 text-[10px] uppercase font-bold mb-1 block">Sede</label>
              <select id="res-sede" onchange="updateResultFilters(); generateRanking()" class="w-full p-2 bg-slate-900 border border-slate-700 rounded-lg text-white text-xs outline-none focus:border-blue-500"></select>
            </div>
            <div>
              <label class="text-slate-400 text-[10px] uppercase font-bold mb-1 block">Série</label>
              <select id="res-serie" onchange="updateResultFilters(); generateRanking()" class="w-full p-2 bg-slate-900 border border-slate-700 rounded-lg text-white text-xs outline-none focus:border-blue-500"></select>
            </div>
            <div>
              <label class="text-slate-400 text-[10px] uppercase font-bold mb-1 block">Turma</label>
              <select id="res-turma" onchange="updateResultFilters(); generateRanking()" class="w-full p-2 bg-slate-900 border border-slate-700 rounded-lg text-white text-xs outline-none focus:border-blue-500">
                <option value="todos">Todas as Turmas</option>
              </select>
            </div>
            <div>
              <label class="text-slate-400 text-[10px] uppercase font-bold mb-1 block">Lado</label>
              <select id="res-lado" onchange="generateRanking()" class="w-full p-2 bg-slate-900 border border-slate-700 rounded-lg text-white text-xs outline-none focus:border-blue-500">
                <option value="todos">Todos os Lados</option>
                <option value="A">Lado A</option>
                <option value="B">Lado B</option>
              </select>
            </div>
            <div>
              <label class="text-slate-400 text-[10px] uppercase font-bold mb-1 block">Grupo</label>
              <select id="res-grupo" onchange="generateRanking()" class="w-full p-2 bg-slate-900 border border-slate-700 rounded-lg text-white text-xs outline-none focus:border-blue-500">
                <option value="todos">Todos os Grupos</option>
              </select>
            </div>
            <div class="flex items-end">
              <button onclick="exportResultsToExcel()" class="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-2 rounded-lg text-xs transition-all shadow-lg shadow-emerald-900/20">
                📊 Exportar
              </button>
            </div>
          </div>
        </div>

        <div id="results-content" class="space-y-8">
          <div class="text-center py-20">
            <div class="loader"></div>
            <p class="text-slate-500 italic text-sm mt-8">Organizando dados do ranking...</p>
          </div>
        </div>
      </div>
    </div>`;

  populateInitialResultFilters();
}

function populateInitialResultFilters() {
  const sedes = [...new Set(allStudents.map(s => s.sede))].filter(Boolean).sort();
  const sedeSelect = document.getElementById('res-sede');
  if (sedeSelect) sedeSelect.innerHTML = sedes.map(s => `<option value="${s}">${s}</option>`).join('');

  updateResultFilters();
  setTimeout(() => generateRanking(), 100);
}

function updateResultFilters() {
  const sedeSel = document.getElementById('res-sede');
  const serieSel = document.getElementById('res-serie');
  const turmaSel = document.getElementById('res-turma');
  const grupoSel = document.getElementById('res-grupo');

  if (!sedeSel || !serieSel || !turmaSel || !grupoSel) return;

  const s = sedeSel.value;
  const sr = serieSel.value;
  const turmaAtual = turmaSel.value;
  const grupoAtual = grupoSel.value;

  let listaFiltrada = allStudents.filter(x => x.sede === s);
  const series = [...new Set(listaFiltrada.map(x => x.serie))].filter(Boolean).sort();

  const serieAnterior = sr;
  serieSel.innerHTML = series.map(x => `<option value="${x}">${x}</option>`).join('');
  if (series.includes(serieAnterior)) serieSel.value = serieAnterior;
  else if (series.length > 0) serieSel.value = series[0];

  const srAtual = serieSel.value;
  listaFiltrada = listaFiltrada.filter(x => x.serie === srAtual);

  const turmas = [...new Set(listaFiltrada.map(x => x.nome_turma))].filter(Boolean).sort();
  turmaSel.innerHTML = '<option value="todos">Todas as Turmas</option>' +
    turmas.map(t => `<option value="${t}">${t}</option>`).join('');

  if (turmas.includes(turmaAtual)) turmaSel.value = turmaAtual;

  let listaTurma = listaFiltrada;
  if (turmaSel.value !== 'todos') {
    listaTurma = listaFiltrada.filter(x => x.nome_turma === turmaSel.value);
  }

  const grupos = [...new Set(listaTurma.map(x => getStudentAssignment(x.ra).grupo))]
    .filter(Boolean)
    .sort((a, b) => a - b);

  grupoSel.innerHTML = '<option value="todos">Todos os Grupos</option>' +
    grupos.map(g => `<option value="${g}">Grupo ${g}</option>`).join('');

  if (grupos.map(String).includes(String(grupoAtual))) grupoSel.value = grupoAtual;
}

async function generateRanking() {
  const sede = document.getElementById('res-sede')?.value;
  const serie = document.getElementById('res-serie')?.value;
  const turmaFiltro = document.getElementById('res-turma')?.value;
  const ladoFiltro = document.getElementById('res-lado')?.value;
  const grupoFiltro = document.getElementById('res-grupo')?.value;
  const container = document.getElementById('results-content');

  if (!sede || !serie || !container) return;

  container.innerHTML = `
    <div class="text-center py-20">
      <div class="loader"></div>
      <p class="text-slate-500 italic mt-8">Consolidando resultados filtrados...</p>
    </div>`;

  try {
    let query = _supabase.from('evaluations_fetec').select('*')
      .eq('sede', sede)
      .eq('serie', serie)
      .eq('disciplina', currentLab);

    if (turmaFiltro !== 'todos') query = query.eq('nome_turma', turmaFiltro);

    let { data: evals, error } = await query;

    if (error) throw error;
    if (!evals || evals.length === 0) {
      container.innerHTML = `<p class="text-center py-20 text-slate-500 italic">Nenhuma avaliação encontrada para os filtros selecionados.</p>`;
      return;
    }

    evals.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));

    const evalsUnicos = [];
    const controleDuplicidade = new Set();

    evals.forEach(e => {
      const projetoChave = e.ra_aluno ? e.ra_aluno : `G|${e.sede}|${e.nome_turma}|${e.lado}|${e.grupo}`;
      const profChave = `${projetoChave}|${e.nome_professor}`;

      if (!controleDuplicidade.has(profChave)) {
        controleDuplicidade.add(profChave);
        evalsUnicos.push(e);
      }
    });

    evals = evalsUnicos;

    if (ladoFiltro !== 'todos') evals = evals.filter(e => e.lado === ladoFiltro);
    if (grupoFiltro !== 'todos') evals = evals.filter(e => String(e.grupo) === String(grupoFiltro));

    const processado = {};

    evals.forEach(e => {
      const key = e.ra_aluno ? e.ra_aluno : `GRUPO|${e.sede}|${e.nome_turma}|${e.lado}|${e.grupo}`;

      if (!processado[key]) {
        let identificacao = "";
        let identificacaoTexto = "";

        if (e.ra_aluno) {
          const aluno = allStudents.find(s => String(s.ra) === String(e.ra_aluno));
          const nomeRaw = aluno ? aluno.nome_aluno : `RA: ${e.ra_aluno}`;
          identificacao = escapeHtml(nomeRaw);
          identificacaoTexto = nomeRaw;
        } else {
          const alunosDaTurma = allStudents.filter(s =>
            s.sede === e.sede && s.serie === e.serie && s.nome_turma === e.nome_turma
          );

          const integrantes = alunosDaTurma.filter(s => {
            const assign = getStudentAssignment(s.ra);
            return String(assign.grupo) === String(e.grupo) && assign.lado === e.lado;
          }).map(s => s.nome_aluno).sort().join(', ');

          const tituloGrupo = `Lado ${e.lado || '?'} - Grupo ${e.grupo || '?'}`;
          identificacao = `
            <div class="flex flex-col">
              <span class="text-white font-bold uppercase tracking-tight">${escapeHtml(tituloGrupo)}</span>
              <span class="text-[9px] text-slate-500 italic leading-tight">${escapeHtml(integrantes || 'Nenhum aluno atribuído')}</span>
            </div>`;
          identificacaoTexto = integrantes ? `${tituloGrupo} - ${integrantes}` : tituloGrupo;
        }

        processado[key] = {
          key: key,
          nome: identificacao,
          nomeTexto: identificacaoTexto,
          avaliacoes: [],
          turma: e.nome_turma,
          apto: false
        };
      }

      const isOitavoCiencias = currentLab === 'ciencias' && String(e.serie).includes('8');
      let notaDesteProf = 0;

      if (isOitavoCiencias) {
        notaDesteProf = (parseFloat(e.nota_pontualidade) || 0) +
          (parseFloat(e.nota_execucao) || 0) +
          (parseFloat(e.nota_criatividade) || 0) +
          (parseFloat(e.nota_cartaz) || 0) +
          (parseFloat(e.nota_apresentacao) || 0);
      } else {
        const n1 = parseFloat(e.nota_oralidade) || 0;
        const n2 = parseFloat(e.nota_postura) || 0;
        const n3 = parseFloat(e.nota_dominio) || 0;
        notaDesteProf = (n1 + n2 + n3) / 3;
      }

      processado[key].avaliacoes.push(notaDesteProf);
      if (e.apto_fetec) processado[key].apto = true;
    });

    const rankingFinal = Object.values(processado).map(obj => {
      const soma = obj.avaliacoes.reduce((acc, n) => acc + n, 0);
      obj.mediaFinal = soma / obj.avaliacoes.length;
      return obj;
    }).sort((a, b) => b.mediaFinal - a.mediaFinal);

    window.lastRankingData = rankingFinal;

    const listaAptos = rankingFinal.filter(r => r.apto === true);
    const listaGeral = rankingFinal.filter(r => r.apto !== true);

    let htmlFinal = '';
    if (listaAptos.length > 0) htmlFinal += renderTabelaRanking(listaAptos, `🌟 Selecionados FETEC`, "border-amber-500/30 bg-amber-500/5", "text-amber-400");
    if (listaGeral.length > 0) htmlFinal += renderTabelaRanking(listaGeral, `📊 Classificação Geral`, "border-slate-700 bg-slate-900/50", "text-slate-400");

    container.innerHTML = htmlFinal || `<p class="text-center py-20 text-slate-500 italic">Nenhum aluno/grupo restou após os filtros.</p>`;
  } catch (err) {
    console.error("Erro no Ranking:", err);
    showToast("Erro ao processar ranking", "error");
  }
}

function renderTabelaRanking(dados, titulo, bordaEstilo, textoEstilo) {
  return `
    <div class="rounded-2xl border ${bordaEstilo} p-5 mb-8 shadow-2xl overflow-hidden">
      <h3 class="${textoEstilo} font-black text-[10px] uppercase tracking-[0.2em] mb-4 flex justify-between items-center">
        <span>${titulo}</span>
        <span class="opacity-40">${dados.length} itens</span>
      </h3>
      <div class="overflow-x-auto custom-scrollbar">
        <table class="w-full text-left text-xs border-collapse">
          <thead>
            <tr class="text-slate-500 border-b border-slate-800">
              <th class="p-3 w-10 text-center">#</th>
              <th class="p-3">Equipe / Aluno</th>
              <th class="p-3 text-center">Turma</th>
              <th class="p-3 text-right">Média</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-800/50">
            ${dados.map((r, idx) => `
              <tr class="hover:bg-white/5 transition-colors">
                <td class="p-3 text-center font-mono opacity-40">${idx + 1}º</td>
                <td class="p-3">
                  <button data-action="show-eval-log" data-key="${escapeHtml(r.key)}" class="text-left group block">
                    <div class="font-bold text-white uppercase group-hover:text-blue-400 transition-colors">${r.nome}</div>
                    <div class="text-[9px] text-blue-500 opacity-0 group-hover:opacity-100 transition-opacity">🔍 Clique para ver notas dos jurados</div>
                  </button>
                </td>
                <td class="p-3 text-center text-slate-400 italic font-medium">${escapeHtml(r.turma)}</td>
                <td class="p-3 text-right font-black text-sm ${textoEstilo}">${r.mediaFinal.toFixed(2)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>`;
}

async function showEvaluationLog(key) {
  const modal = document.getElementById('log-modal');
  const body = document.getElementById('log-table-body');
  const title = document.getElementById('log-title');
  const subtitle = document.getElementById('log-subtitle');

  if (!modal) return console.error("Modal de log não encontrado!");

  body.innerHTML = `<tr><td colspan="5" class="p-10 text-center italic text-slate-500">Buscando histórico de jurados...</td></tr>`;
  modal.classList.remove('hidden');

  try {
    const isGroup = key.includes('GRUPO|');
    let query = _supabase.from('evaluations_fetec').select('*').eq('disciplina', currentLab);

    if (isGroup) {
      const [, sede, turma, lado, grupoNum] = key.split('|');
      query = query.eq('sede', sede)
        .eq('nome_turma', turma)
        .eq('lado', lado)
        .eq('grupo', grupoNum);
    } else {
      query = query.eq('ra_aluno', key);
    }

    const { data, error } = await query;
    if (error) throw error;

    if (!data || data.length === 0) {
      body.innerHTML = `<tr><td colspan="5" class="p-10 text-center text-slate-500">Nenhum registro detalhado para este projeto.</td></tr>`;
      return;
    }

    data.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));

    const dadosUnicos = [];
    const professoresVistos = new Set();

    data.forEach(ev => {
      if (!professoresVistos.has(ev.nome_professor)) {
        professoresVistos.add(ev.nome_professor);
        dadosUnicos.push(ev);
      }
    });

    title.innerText = isGroup ? `Histórico: Grupo ${dadosUnicos[0].grupo} (${dadosUnicos[0].lado})` : `Histórico: ${dadosUnicos[0].ra_aluno}`;
    subtitle.innerText = `${dadosUnicos[0].sede} | ${dadosUnicos[0].nome_turma}`;

    body.innerHTML = dadosUnicos.map(ev => {
      const isOitavoCiencias = currentLab === 'ciencias' && String(ev.serie).includes('8');
      let detalhesNotas = '';
      let notaFinal = 0;

      if (isOitavoCiencias) {
        const nP = parseFloat(ev.nota_pontualidade) || 0;
        const nE = parseFloat(ev.nota_execucao) || 0;
        const nC = parseFloat(ev.nota_criatividade) || 0;
        const nCa = parseFloat(ev.nota_cartaz) || 0;
        const nA = parseFloat(ev.nota_apresentacao) || 0;

        notaFinal = nP + nE + nC + nCa + nA;

        detalhesNotas = `
          <div class="grid grid-cols-5 gap-1 text-[9px] font-mono text-slate-400 text-center">
            <div class="bg-slate-800 rounded p-1" title="Pontualidade e Org.">P:${nP}</div>
            <div class="bg-slate-800 rounded p-1" title="Execução">E:${nE}</div>
            <div class="bg-slate-800 rounded p-1" title="Criatividade">C:${nC}</div>
            <div class="bg-slate-800 rounded p-1" title="Cartaz">K:${nCa}</div>
            <div class="bg-slate-800 rounded p-1" title="Apresentação">A:${nA}</div>
          </div>`;
      } else {
        const nOral = parseFloat(ev.nota_oralidade) || 0;
        const nPost = parseFloat(ev.nota_postura) || 0;
        const nDom = parseFloat(ev.nota_dominio) || 0;

        notaFinal = (nOral + nPost + nDom) / 3;

        detalhesNotas = `
          <div class="grid grid-cols-3 gap-2 text-[10px] font-mono text-slate-400 text-center">
            <div class="bg-slate-800 rounded p-1" title="Oralidade">O: ${nOral.toFixed(1)}</div>
            <div class="bg-slate-800 rounded p-1" title="Postura">P: ${nPost.toFixed(1)}</div>
            <div class="bg-slate-800 rounded p-1" title="Domínio">D: ${nDom.toFixed(1)}</div>
          </div>`;
      }

      return `
        <tr class="border-b border-slate-800/50 hover:bg-white/5 transition-colors">
          <td class="p-3">
            <span class="font-bold text-blue-400 block">${escapeHtml(ev.nome_professor)}</span>
            <span class="text-[9px] text-slate-500 uppercase tracking-tighter italic">Avaliador</span>
          </td>
          <td class="p-3">${detalhesNotas}</td>
          <td class="p-3">
            <span class="text-sm font-black text-white bg-blue-600/20 border border-blue-500/30 px-2 py-1 rounded">
              ${notaFinal.toFixed(2)}
            </span>
          </td>
          <td class="p-3">
            <p class="text-[11px] text-slate-400 italic leading-snug max-w-xs break-words">
              ${ev.observacao ? escapeHtml(ev.observacao) : '<span class="opacity-20 text-[9px]">Nenhum comentário registrado.</span>'}
            </p>
          </td>
          <td class="p-3 text-center">
            ${ev.apto_fetec
              ? '<span class="text-amber-500 text-lg" title="Apto para FETEC">★</span>'
              : '<span class="text-slate-700" title="Não selecionado">☆</span>'}
          </td>
        </tr>`;
    }).join('');
  } catch (err) {
    console.error("Erro no Histórico:", err);
    body.innerHTML = `<tr><td colspan="5" class="p-10 text-center text-red-500 font-bold">Falha ao buscar os dados do histórico.</td></tr>`;
  }
}

function closeLogModal() {
  document.getElementById('log-modal').classList.add('hidden');
}

// =====================================================================
// 8. EXPORTAÇÃO PARA EXCEL
// =====================================================================
function exportAttendanceToExcel() {
  const dKeyBR = selectedDate.toLocaleDateString('pt-BR');
  const dKeyISO = getLocalDateKey(selectedDate);
  const sede = document.getElementById('attendance-filter-sede')?.value || 'todos';
  const serie = document.getElementById('attendance-filter-serie')?.value || 'todos';
  const turno = document.getElementById('attendance-filter-turno')?.value || 'todos';

  const list = allStudents.filter(x =>
    (sede === 'todos' || x.sede === sede) &&
    (serie === 'todos' || x.serie === serie) &&
    (turno === 'todos' || x.nome_turma === turno)
  ).sort((a, b) => a.nome_aluno.localeCompare(b.nome_aluno));

  if (list.length === 0) return showToast("Nenhum dado para exportar", "error");

  const excelData = list.map((s, index) => {
    const att = allAttendances.find(a => a.ra === s.ra && a.data_presenca === dKeyISO && a.disciplina === currentLab);
    const present = att ? att.presente : true;
    return {
      "Nº": index + 1,
      "Nome do Aluno": s.nome_aluno,
      "RA": s.ra,
      "Turma": s.nome_turma,
      "Sede": s.sede,
      "Status": present ? "PRESENTE" : "AUSENTE"
    };
  });

  const ws = XLSX.utils.json_to_sheet(excelData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Frequencia");
  XLSX.writeFile(wb, `Frequencia_${currentLab}_${dKeyBR.replace(/\//g, '-')}.xlsx`);
}

function exportResultsToExcel() {
  if (!window.lastRankingData || window.lastRankingData.length === 0) {
    return showToast("Nenhum ranking para exportar!", "error");
  }

  const excelData = window.lastRankingData.map((r, idx) => {
    const nomeLimpo = String(r.nomeTexto ?? r.nome ?? '').trim().replace(/\s+/g, ' ');

    return {
      "Classificação": (idx + 1) + "º",
      "Equipe / Aluno": nomeLimpo,
      "Turma": r.turma,
      "Média Final": parseFloat(r.mediaFinal.toFixed(2)),
      "Status FETEC": r.apto ? "SELECIONADO" : "Classificação Geral"
    };
  });

  const ws = XLSX.utils.json_to_sheet(excelData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Ranking");
  XLSX.writeFile(wb, `Ranking_FETEC_${currentLab}.xlsx`);
}

function exportStudentListToExcel() {
  if (filteredStudents.length === 0) return showToast("Nenhum dado para exportar", "error");

  const excelData = [...filteredStudents].sort((a, b) => a.nome_aluno.localeCompare(b.nome_aluno)).map((s, index) => {
    const assign = getStudentAssignment(s.ra);
    return {
      "Nº": index + 1,
      "Nome do Aluno": s.nome_aluno,
      "RA": s.ra,
      "Sede": s.sede,
      "Série": s.serie,
      "Turma": s.nome_turma,
      "Lado": assign.lado || "Sem Lado",
      "Grupo": assign.grupo || "Sem Grupo"
    };
  });

  const ws = XLSX.utils.json_to_sheet(excelData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Alunos");
  XLSX.writeFile(wb, `Lista_Alunos_${currentLab}.xlsx`);
}

// =====================================================================
// 9. MÓDULO DE ACOMPANHAMENTO: GESTÃO DE PROJETOS E ETAPAS
// =====================================================================
function openAdminProjectsModal() {
  selectedAdminProjectId = null;
  document.getElementById('admin-proj-lab').innerText = getLabLabel();

  const series = [...new Set(allStudents.map(s => s.serie))].filter(Boolean).sort();
  document.getElementById('new-project-serie').innerHTML = '<option value="">Selecione a Série...</option>' +
    series.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');

  document.getElementById('admin-projects-modal').classList.remove('hidden');
  renderAdminProjects();
  renderAdminStages();
}

function closeAdminProjectsModal() {
  document.getElementById('admin-projects-modal').classList.add('hidden');
}

function renderAdminProjects() {
  const list = document.getElementById('admin-project-list');
  const myProjects = allProjects.filter(p => p.disciplina === currentLab);

  if (myProjects.length === 0) {
    list.innerHTML = `<p class="text-slate-500 text-xs italic p-4 text-center">Nenhum projeto cadastrado.</p>`;
    return;
  }

  list.innerHTML = myProjects.sort((a, b) => new Date(a.created_at) - new Date(b.created_at)).map(p => {
    const isSelected = p.id === selectedAdminProjectId;
    return `
      <div class="flex justify-between items-center p-3 rounded-lg border transition-all ${isSelected ? 'bg-blue-900/40 border-blue-500' : 'bg-slate-800 border-slate-700 hover:border-slate-500'} cursor-pointer" data-action="select-admin-project" data-id="${escapeHtml(p.id)}" data-name="${escapeHtml(p.nome_projeto)}">
        <div class="flex flex-col truncate pr-2">
          <span class="text-white text-sm font-medium">${escapeHtml(p.nome_projeto)}</span>
          <span class="text-slate-500 text-[10px] uppercase tracking-wider">${escapeHtml(p.serie || 'Série não definida')}</span>
        </div>
        <button data-action="delete-admin-project" data-id="${escapeHtml(p.id)}" class="text-red-400 hover:text-red-300 px-2">🗑️</button>
      </div>`;
  }).join('');
}

function selectAdminProject(id, nome) {
  selectedAdminProjectId = id;
  document.getElementById('selected-project-title').innerText = `✏️ Editando: ${nome}`;
  renderAdminProjects();
  renderAdminStages();
}

function renderAdminStages() {
  const overlay = document.getElementById('stage-empty-state');
  const list = document.getElementById('admin-stage-list');
  const inputOrdem = document.getElementById('new-stage-order');

  if (!selectedAdminProjectId) {
    overlay.classList.remove('hidden');
    return;
  }

  overlay.classList.add('hidden');
  const myStages = allStages.filter(s => s.projeto_id === selectedAdminProjectId).sort((a, b) => a.ordem - b.ordem);
  inputOrdem.value = myStages.length > 0 ? myStages[myStages.length - 1].ordem + 1 : 1;

  if (myStages.length === 0) {
    list.innerHTML = `<p class="text-slate-500 text-xs italic p-4 text-center border border-dashed border-slate-700 rounded-lg">Nenhuma etapa. Adicione a primeira acima!</p>`;
    return;
  }

  list.innerHTML = myStages.map(s => `
    <div class="flex justify-between items-center p-3 rounded-lg bg-slate-800 border border-slate-700 hover:border-emerald-500/50 transition-colors">
      <div class="flex items-center gap-3">
        <span class="bg-emerald-900/50 text-emerald-400 font-black w-6 h-6 rounded flex items-center justify-center text-xs">${escapeHtml(s.ordem)}</span>
        <span class="text-white text-sm">${escapeHtml(s.nome_etapa)}</span>
      </div>
      <button data-action="delete-admin-stage" data-id="${escapeHtml(s.id)}" class="text-red-400 hover:text-red-300 px-2">✕</button>
    </div>`).join('');
}

async function saveProject() {
  const inputName = document.getElementById('new-project-name');
  const inputSerie = document.getElementById('new-project-serie');
  const nome = inputName.value.trim();
  const serie = inputSerie.value;

  if (!serie) return showToast("Selecione a série do projeto!", "error");
  if (!nome) return showToast("Digite o nome do projeto!", "error");

  showLoading("Salvando projeto...");
  const payload = {
    nome_projeto: nome,
    serie: serie,
    ano: new Date().getFullYear().toString(),
    disciplina: currentLab
  };

  try {
    const { data, error } = await _supabase.from('projetos').insert([payload]).select();
    if (error) throw error;

    allProjects.push(data[0]);
    inputName.value = '';
    renderAdminProjects();
    showToast("Projeto criado!", "success");
  } catch (err) {
    showToast("Erro ao criar projeto", "error");
  } finally {
    hideLoading();
  }
}

async function saveStage() {
  const inputName = document.getElementById('new-stage-name');
  const inputOrder = document.getElementById('new-stage-order');
  const nome = inputName.value.trim();
  const ordem = parseInt(inputOrder.value);

  if (!nome || isNaN(ordem)) return showToast("Preencha nome e número da etapa", "error");
  if (!selectedAdminProjectId) return showToast("Selecione um projeto antes", "error");

  showLoading("Salvando etapa...");
  const payload = { projeto_id: selectedAdminProjectId, nome_etapa: nome, ordem: ordem };

  try {
    const { data, error } = await _supabase.from('etapas_projeto').insert([payload]).select();
    if (error) throw error;

    allStages.push(data[0]);
    inputName.value = '';
    renderAdminStages();
  } catch (err) {
    showToast("Erro ao criar etapa", "error");
  } finally {
    hideLoading();
  }
}

async function deleteProject(id) {
  if (!confirm("Certeza? Isso apagará o projeto e TODAS as etapas/notas dele!")) return;
  showLoading("Excluindo...");
  const { error } = await _supabase.from('projetos').delete().eq('id', id);
  hideLoading();
  if (error) return showToast("Erro ao excluir", "error");

  allProjects = allProjects.filter(p => p.id !== id);
  if (selectedAdminProjectId === id) selectedAdminProjectId = null;
  renderAdminProjects();
  renderAdminStages();
  showToast("Projeto apagado", "success");
}

async function deleteStage(id) {
  showLoading("Excluindo...");
  const { error } = await _supabase.from('etapas_projeto').delete().eq('id', id);
  hideLoading();
  if (error) return showToast("Erro ao excluir", "error");

  allStages = allStages.filter(s => s.id !== id);
  renderAdminStages();
}

// =====================================================================
// 10. MÓDULO DE ACOMPANHAMENTO: TELA DO PROFESSOR
// =====================================================================
function renderTrackingScreen() {
  currentScreen = 'tracking';
  const app = document.getElementById('app');

  app.innerHTML = `
    <div class="min-h-full p-4 md:p-8">
      <div class="max-w-7xl mx-auto">
        ${renderNavigationHeader()}

        <div class="bg-slate-800 p-6 rounded-xl border border-purple-500 mb-6 space-y-6 shadow-xl transition-colors duration-500">
          <div class="flex flex-col md:flex-row justify-between items-center gap-4 border-b border-slate-700 pb-4">
            <h2 class="text-white font-bold text-xl flex items-center gap-2">
              <span class="bg-purple-600 w-2 h-6 rounded-full"></span>
              Acompanhamento de Equipes - <span class="uppercase">${getLabLabel()}</span>
            </h2>
          </div>

          <div class="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div>
              <label class="text-slate-400 text-[10px] uppercase font-bold mb-1 block">Sede</label>
              <select id="trk-sede" onchange="updateTrackingFilters()" class="w-full p-2 bg-slate-900 border border-slate-700 rounded-lg text-white text-xs outline-none focus:border-purple-500"></select>
            </div>
            <div>
              <label class="text-slate-400 text-[10px] uppercase font-bold mb-1 block">Série</label>
              <select id="trk-serie" onchange="updateTrackingFilters()" class="w-full p-2 bg-slate-900 border border-slate-700 rounded-lg text-white text-xs outline-none focus:border-purple-500"></select>
            </div>
            <div>
              <label class="text-slate-400 text-[10px] uppercase font-bold mb-1 block">Turma</label>
              <select id="trk-turma" onchange="applyTrackingList()" class="w-full p-2 bg-slate-900 border border-slate-700 rounded-lg text-white text-xs outline-none focus:border-purple-500"></select>
            </div>
            <div>
              <label class="text-slate-400 text-[10px] uppercase font-bold mb-1 block">Lado</label>
              <select id="trk-lado" onchange="applyTrackingList()" class="w-full p-2 bg-slate-900 border border-slate-700 rounded-lg text-white text-xs outline-none focus:border-purple-500">
                <option value="todos">Todos</option>
                <option value="A">Lado A</option>
                <option value="B">Lado B</option>
              </select>
            </div>
            <div>
              <label class="text-purple-400 text-[10px] uppercase font-black mb-1 block drop-shadow-md">Projeto Vigente</label>
              <select id="trk-projeto" onchange="applyTrackingList()" class="w-full p-2 bg-purple-900/30 border border-purple-500/50 rounded-lg text-white font-bold text-xs outline-none focus:border-purple-400"></select>
            </div>
          </div>
        </div>

        <div id="tracking-container" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 pb-20"></div>
      </div>
    </div>`;

  populateTrackingInitialFilters();
}

function populateTrackingInitialFilters() {
  const sedes = [...new Set(allStudents.map(s => s.sede))].filter(Boolean).sort();
  const series = [...new Set(allStudents.map(s => s.serie))].filter(Boolean).sort();

  document.getElementById('trk-sede').innerHTML = sedes.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
  document.getElementById('trk-serie').innerHTML = series.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');

  updateTrackingFilters();
}

function updateTrackingFilters() {
  const s = document.getElementById('trk-sede')?.value;
  const sr = document.getElementById('trk-serie')?.value;

  const listaFiltrada = allStudents.filter(x => x.sede === s && x.serie === sr);
  const turmas = [...new Set(listaFiltrada.map(x => x.nome_turma))].filter(Boolean).sort();

  const selectTurma = document.getElementById('trk-turma');
  const turmaAnterior = selectTurma.value;
  selectTurma.innerHTML = turmas.map(t => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
  if (turmas.includes(turmaAnterior)) selectTurma.value = turmaAnterior;

  const projSelect = document.getElementById('trk-projeto');
  const projetosDaSerie = allProjects.filter(p => p.serie === sr && p.disciplina === currentLab);

  if (projetosDaSerie.length === 0) {
    projSelect.innerHTML = '<option value="">Nenhum projeto cadastrado...</option>';
    projSelect.disabled = true;
  } else {
    projSelect.disabled = false;
    projSelect.innerHTML = projetosDaSerie
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
      .map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.nome_projeto)}</option>`).join('');
  }

  applyTrackingList();
}

function applyTrackingList() {
  const sede = document.getElementById('trk-sede')?.value;
  const serie = document.getElementById('trk-serie')?.value;
  const turma = document.getElementById('trk-turma')?.value;
  const ladoFiltro = document.getElementById('trk-lado')?.value;
  const projetoId = document.getElementById('trk-projeto')?.value;
  const cont = document.getElementById('tracking-container');

  if (!cont) return;

  if (!projetoId) {
    cont.innerHTML = `
      <div class="col-span-full text-center py-20 bg-slate-900/50 rounded-2xl border border-dashed border-slate-700">
        <p class="text-white font-bold text-lg">Sem Projetos Ativos</p>
        <p class="text-slate-500 text-sm mt-2">Peça ao Administrador para cadastrar um projeto para o <b class="text-purple-400">${escapeHtml(serie)}</b> na Engrenagem ⚙️ Projetos.</p>
      </div>`;
    return;
  }

  const alunosTurma = allStudents.filter(s => s.sede === sede && s.serie === serie && s.nome_turma === turma);
  const equipes = {};

  alunosTurma.forEach(aluno => {
    const assign = getStudentAssignment(aluno.ra);
    if (!assign.grupo || !assign.lado) return;
    if (ladoFiltro !== 'todos' && assign.lado !== ladoFiltro) return;

    const key = `${assign.lado}-${assign.grupo}`;
    if (!equipes[key]) equipes[key] = { lado: assign.lado, grupo: assign.grupo, nomes: [] };
    equipes[key].nomes.push(aluno.nome_aluno);
  });

  const chavesOrdenadas = Object.keys(equipes).sort();

  if (chavesOrdenadas.length === 0) {
    cont.innerHTML = `<div class="col-span-full text-center py-10 text-slate-500 italic">Nenhuma equipe formada nesta turma. Use a aba "Gestão" para atribuir os alunos.</div>`;
    return;
  }

  const etapasDoProjeto = allStages.filter(e => e.projeto_id === projetoId).sort((a, b) => a.ordem - b.ordem);

  cont.innerHTML = chavesOrdenadas.map(k => {
    const eq = equipes[k];
    const integrantes = eq.nomes.sort().join(', ');

    const prog = allProgress.find(p =>
      p.sede === sede && p.serie === serie && p.nome_turma === turma &&
      p.lado === eq.lado && String(p.grupo) === String(eq.grupo) &&
      p.projeto_id === projetoId && p.disciplina === currentLab
    );
    const etapaAtualId = prog ? prog.etapa_atual_id : null;

    return renderTrackingCard(eq.lado, eq.grupo, integrantes, projetoId, etapasDoProjeto, etapaAtualId);
  }).join('');
}

function renderTrackingCard(lado, grupo, integrantes, projetoId, etapas, etapaAtualId) {
  const etapaEncontradaIndex = etapas.findIndex(e => e.id === etapaAtualId);

  const etapasHtml = etapas.map((etapa, idx) => {
    const isCompleted = idx <= etapaEncontradaIndex;
    let targetEtapaId = etapa.id;

    if (etapa.id === etapaAtualId) {
      targetEtapaId = idx > 0 ? etapas[idx - 1].id : '';
    }

    const bolinhaClass = isCompleted
      ? "bg-purple-500 text-white border-purple-500 shadow-[0_0_15px_rgba(168,85,247,0.5)] scale-110"
      : "bg-slate-800 text-slate-500 border-slate-600 hover:border-purple-400 hover:text-purple-400";

    const linhaClass = idx < etapas.length - 1
      ? (idx < etapaEncontradaIndex ? "bg-purple-500" : "bg-slate-700")
      : "";

    return `
      <div class="flex flex-col items-center relative flex-1 group cursor-pointer" data-action="save-team-progress" data-lado="${escapeHtml(lado)}" data-grupo="${escapeHtml(grupo)}" data-projeto-id="${escapeHtml(projetoId)}" data-etapa-id="${escapeHtml(targetEtapaId)}">
        <div class="w-8 h-8 rounded-full border-2 flex items-center justify-center text-xs font-black z-10 transition-all duration-300 ${bolinhaClass}">
          ${isCompleted ? '✓' : escapeHtml(etapa.ordem)}
        </div>
        <div class="text-[9px] text-center mt-2 font-medium ${isCompleted ? 'text-purple-300 font-bold' : 'text-slate-500 group-hover:text-slate-300'} break-words px-1 leading-tight">
          ${escapeHtml(etapa.nome_etapa)}
        </div>
        ${idx < etapas.length - 1 ? `<div class="absolute top-4 left-1/2 w-full h-[2px] -z-0 transition-colors ${linhaClass}"></div>` : ''}
      </div>`;
  }).join('');

  return `
    <div class="bg-slate-900 p-5 rounded-2xl border border-slate-700 hover:border-purple-500/50 transition-all shadow-lg flex flex-col h-full relative overflow-hidden">
      ${etapaEncontradaIndex === etapas.length - 1 && etapas.length > 0 ? '<div class="absolute top-0 right-0 bg-purple-600 text-[9px] font-black px-3 py-1 rounded-bl-lg">CONCLUÍDO 🏆</div>' : ''}
      <div class="flex flex-col border-b border-slate-800 pb-3 mb-5 pr-8">
        <h3 class="text-white font-black text-xl leading-none">LADO ${escapeHtml(lado)} - GRUPO ${escapeHtml(grupo)}</h3>
        <p class="text-slate-500 text-[10px] mt-1 italic leading-tight line-clamp-2" title="${escapeHtml(integrantes)}">${escapeHtml(integrantes)}</p>
      </div>
      <div class="flex justify-between items-start w-full mt-auto pt-2">
        ${etapas.length > 0 ? etapasHtml : '<p class="text-xs text-slate-500 italic w-full text-center bg-slate-800/50 p-2 rounded">O admin ainda não inseriu as etapas deste projeto.</p>'}
      </div>
    </div>`;
}

async function saveTeamProgress(lado, grupo, projetoId, etapaId) {
  const sede = document.getElementById('trk-sede').value;
  const serie = document.getElementById('trk-serie').value;
  const turma = document.getElementById('trk-turma').value;

  showLoading("Registrando...");

  const payload = {
    sede,
    serie,
    nome_turma: turma,
    lado,
    grupo: parseInt(grupo),
    projeto_id: projetoId,
    etapa_atual_id: etapaId,
    disciplina: currentLab,
    atualizado_por: currentUser
  };

  try {
    const { data, error } = await _supabase
      .from('progresso_equipes')
      .upsert([payload], { onConflict: 'sede,serie,nome_turma,lado,grupo,projeto_id,disciplina' })
      .select();

    if (error) throw error;

    const progIndex = allProgress.findIndex(p =>
      p.sede === sede && p.serie === serie && p.nome_turma === turma &&
      p.lado === lado && String(p.grupo) === String(grupo) &&
      p.projeto_id === projetoId && p.disciplina === currentLab
    );

    if (progIndex !== -1) allProgress[progIndex] = data[0];
    else allProgress.push(data[0]);

    applyTrackingList();
    showToast("Progresso salvo!", "success");
  } catch (err) {
    console.error(err);
    showToast("Erro ao registrar progresso no banco.", "error");
  } finally {
    hideLoading();
  }
}

// =====================================================================
// 11. MÓDULO CALENDÁRIO: GESTÃO E PROJEÇÃO DE LADOS A/B
// =====================================================================
function openCalendarManagementModal() {
  document.getElementById('calendar-management-modal').classList.remove('hidden');

  const sedes = [...new Set(allStudents.map(s => s.sede))].filter(Boolean).sort();
  const sedeOpts = '<option value="">Selecione a Sede...</option>' + sedes.map(s => `<option value="${s}">${s}</option>`).join('');
  const sedeEvOpts = '<option value="todos">Todas</option>' + sedes.map(s => `<option value="${s}">${s}</option>`).join('');

  document.getElementById('cal-dia-sede').innerHTML = sedeOpts;
  document.getElementById('cal-horario-sede').innerHTML = sedeOpts;
  document.getElementById('cal-ev-sede').innerHTML = sedeEvOpts;

  document.getElementById('cal-dia-serie').innerHTML = '<option value="">Selecione a Série...</option>';
  document.getElementById('cal-dia-turma').innerHTML = '<option value="">Selecione a Turma...</option>';
  document.getElementById('cal-horario-serie').innerHTML = '<option value="">Série...</option>';
  document.getElementById('cal-horario-turma').innerHTML = '<option value="">Turma...</option>';
  document.getElementById('cal-ev-serie').innerHTML = '<option value="todos">Todas</option>';
  document.getElementById('cal-ev-turma').innerHTML = '<option value="todos">Todas</option>';

  document.getElementById('cal-dia-aula').value = getLocalDateKey();

  renderHorariosFixos();
  renderEventosGlobais();
  switchCalendarTab('diario');
}

function closeCalendarManagementModal() {
  document.getElementById('calendar-management-modal').classList.add('hidden');
}

function switchCalendarTab(tabName) {
  const tabs = ['diario', 'horarios', 'eventos'];
  tabs.forEach(t => {
    document.getElementById(`tab-content-${t}`).classList.add('hidden');
    const btn = document.getElementById(`tab-btn-${t}`);
    btn.classList.remove('bg-amber-600', 'text-white');
    btn.classList.add('bg-slate-700', 'text-slate-400');
  });

  document.getElementById(`tab-content-${tabName}`).classList.remove('hidden');
  const activeBtn = document.getElementById(`tab-btn-${tabName}`);
  activeBtn.classList.remove('bg-slate-700', 'text-slate-400');
  activeBtn.classList.add('bg-amber-600', 'text-white');

  if (tabName === 'horarios') renderHorariosFixos();
  if (tabName === 'eventos') renderEventosGlobais();
}

function updateCalSeries(context) {
  const prefix = context === 'diario' ? 'cal-dia' : 'cal-horario';
  const sede = document.getElementById(`${prefix}-sede`).value;

  const series = [...new Set(allStudents.filter(s => s.sede === sede).map(s => s.serie))].filter(Boolean).sort();
  document.getElementById(`${prefix}-serie`).innerHTML =
    `<option value="">${context === 'diario' ? 'Selecione a Série...' : 'Série...'}</option>` +
    series.map(s => `<option value="${s}">${s}</option>`).join('');

  document.getElementById(`${prefix}-turma`).innerHTML =
    `<option value="">${context === 'diario' ? 'Selecione a Turma...' : 'Turma...'}</option>`;

  if (context === 'diario') calcularPrevisaoTurma();
}

function updateCalTurmas(context) {
  const prefix = context === 'diario' ? 'cal-dia' : 'cal-horario';
  const sede = document.getElementById(`${prefix}-sede`).value;
  const serie = document.getElementById(`${prefix}-serie`).value;

  const turmas = [...new Set(allStudents.filter(s => s.sede === sede && s.serie === serie).map(s => s.nome_turma))].filter(Boolean).sort();
  document.getElementById(`${prefix}-turma`).innerHTML =
    `<option value="">${context === 'diario' ? 'Selecione a Turma...' : 'Turma...'}</option>` +
    turmas.map(t => `<option value="${t}">${t}</option>`).join('');

  if (context === 'diario') calcularPrevisaoTurma();
}

function updateCalEventSeries() {
  const sede = document.getElementById('cal-ev-sede').value;
  const series = sede === 'todos'
    ? []
    : [...new Set(allStudents.filter(s => s.sede === sede).map(s => s.serie))].filter(Boolean).sort();
  document.getElementById('cal-ev-serie').innerHTML = '<option value="todos">Todas</option>' + series.map(s => `<option value="${s}">${s}</option>`).join('');
  document.getElementById('cal-ev-turma').innerHTML = '<option value="todos">Todas</option>';
}

function updateCalEventTurmas() {
  const sede = document.getElementById('cal-ev-sede').value;
  const serie = document.getElementById('cal-ev-serie').value;
  const turmas = (sede === 'todos' || serie === 'todos')
    ? []
    : [...new Set(allStudents.filter(s => s.sede === sede && s.serie === serie).map(s => s.nome_turma))].filter(Boolean).sort();
  document.getElementById('cal-ev-turma').innerHTML = '<option value="todos">Todas</option>' + turmas.map(t => `<option value="${t}">${t}</option>`).join('');
}

function renderHorariosFixos() {
  const list = document.getElementById('lista-horarios-fixos');
  if (!list) return;
  const meusHorarios = allSchedules.filter(s => s.disciplina === currentLab);

  if (meusHorarios.length === 0) {
    list.innerHTML = `<p class="text-slate-500 italic p-4 text-center border border-dashed border-slate-700 rounded-lg">Nenhum horário fixo cadastrado.</p>`;
    return;
  }

  const diasNomes = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

  list.innerHTML = meusHorarios.sort((a, b) => a.dia_semana - b.dia_semana).map(s => `
    <div class="flex justify-between items-center bg-slate-800 p-3 rounded-lg border border-slate-700">
      <div>
        <p class="text-white font-bold text-sm">${escapeHtml(s.nome_turma)} <span class="text-slate-500 text-[10px] font-normal uppercase">(${escapeHtml(s.sede)})</span></p>
        <p class="text-blue-400 text-xs font-bold uppercase mt-1">🗓️ Toda ${diasNomes[s.dia_semana]}</p>
      </div>
      <button data-action="delete-horario" data-id="${escapeHtml(s.id)}" class="text-red-400 hover:text-red-300">🗑️</button>
    </div>`).join('');
}

function renderEventosGlobais() {
  const list = document.getElementById('lista-eventos-globais');
  if (!list) return;
  const meusEventos = allEvents.filter(s => s.disciplina === currentLab);

  if (meusEventos.length === 0) {
    list.innerHTML = `<p class="text-slate-500 italic p-4 text-center border border-dashed border-slate-700 rounded-lg">Nenhum bloqueio/evento cadastrado.</p>`;
    return;
  }

  const cores = {
    feriado: 'text-emerald-400',
    provas: 'text-red-400',
    ferias: 'text-blue-400',
    outros: 'text-amber-400'
  };

  list.innerHTML = meusEventos.sort((a, b) => new Date(a.data_inicio) - new Date(b.data_inicio)).map(ev => {
    const dtIni = ev.data_inicio.split('-').reverse().join('/');
    const dtFim = ev.data_fim.split('-').reverse().join('/');
    const escopo = [ev.sede, ev.serie, ev.nome_turma].filter(Boolean).join(' • ') || 'Geral (Todas as turmas)';
    return `
      <div class="flex justify-between items-center bg-slate-800 p-3 rounded-lg border border-slate-700">
        <div>
          <p class="text-white font-bold text-sm flex flex-wrap items-center gap-2">
            <span class="${cores[ev.tipo] || 'text-white'} text-[10px] uppercase font-black bg-slate-900 px-2 py-1 rounded">${escapeHtml(ev.tipo)}</span>
            ${escapeHtml(ev.titulo)}
          </p>
          <p class="text-slate-400 text-xs mt-1">De ${escapeHtml(dtIni)} até ${escapeHtml(dtFim)} <span class="text-slate-500">• ${escapeHtml(escopo)}</span></p>
        </div>
        <button data-action="delete-evento" data-id="${escapeHtml(ev.id)}" class="text-red-400 hover:text-red-300 px-2">🗑️</button>
      </div>`;
  }).join('');
}

async function deleteData(tabela, id, arrayGlobal, renderFunc) {
  if (!confirm("Deseja excluir este item?")) return;
  showLoading("Excluindo...");
  const { error } = await _supabase.from(tabela).delete().eq('id', id);
  hideLoading();
  if (error) return showToast("Erro ao excluir", "error");

  if (arrayGlobal === 'allSchedules') {
    allSchedules = allSchedules.filter(item => item.id !== id);
  } else if (arrayGlobal === 'allEvents') {
    allEvents = allEvents.filter(item => item.id !== id);
  }

  renderFunc();
  calcularPrevisaoTurma();
}

function calcularPrevisaoTurma() {
  const dateStr = document.getElementById('cal-dia-aula')?.value;
  const sede = document.getElementById('cal-dia-sede')?.value;
  const serie = document.getElementById('cal-dia-serie')?.value;
  const turma = document.getElementById('cal-dia-turma')?.value;
  const painel = document.getElementById('painel-previsao-aula');

  if (!painel) return;

  if (!dateStr || !sede || !serie || !turma) {
    painel.innerHTML = `<p class="text-slate-500 italic">Selecione Data, Sede, Série e Turma para carregar a projeção.</p>`;
    return;
  }

  const dataSelecionada = new Date(dateStr + 'T12:00:00');
  const horario = allSchedules.find(s => s.sede === sede && s.nome_turma === turma && s.disciplina === currentLab);

  if (!horario) {
    painel.innerHTML = `
      <div class="bg-amber-900/20 p-4 sm:p-6 rounded-xl border border-amber-500/30 w-full text-center">
        <h4 class="text-amber-400 font-bold text-lg mb-2">Turma sem Horário Fixo</h4>
        <p class="text-slate-300 text-sm mb-4">O algoritmo precisa saber em qual dia da semana essa turma tem aula.</p>
        <p class="text-xs text-amber-500 font-bold uppercase tracking-widest">Vá na aba "⏰ Horários Fixos" e defina.</p>
      </div>`;
    return;
  }

  const diasNomes = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  let avisoDiaExtra = "";
  if (dataSelecionada.getDay() !== horario.dia_semana) {
    avisoDiaExtra = `<p class="text-amber-400 text-[10px] uppercase font-bold mb-4 border border-amber-500/30 bg-amber-900/20 py-1.5 px-3 rounded inline-block">⚠️ Atenção: O dia normal desta turma é ${diasNomes[horario.dia_semana]}</p>`;
  }

  // 1. Log já existente
  const logHoje = allClassLogs.find(l => l.sede === sede && l.nome_turma === turma && l.data_aula === dateStr && l.disciplina === currentLab);
  if (logHoje) {
    const msg = logHoje.status === 'realizada'
      ? `<span class="text-emerald-400">✅ Aula Realizada (Lado ${escapeHtml(logHoje.lado_presente)})</span>`
      : `<span class="text-red-400">❌ Aula Cancelada</span>`;

    painel.innerHTML = `
      <div class="bg-slate-800 p-4 sm:p-6 rounded-xl border border-slate-600 w-full shadow-lg">
        ${avisoDiaExtra}
        <h4 class="text-white font-bold text-lg mb-2">Registro Já Existente</h4>
        <p class="text-sm font-bold bg-slate-900 py-3 rounded-lg border border-slate-700 mb-4">${msg}</p>
        <p class="text-xs text-slate-400 mb-4">Você pode sobrepor esse registro lançando um novo abaixo.</p>
        <div class="flex flex-col sm:flex-row gap-2 justify-center">
          <button data-action="registrar-aula" data-date="${escapeHtml(dateStr)}" data-sede="${escapeHtml(sede)}" data-serie="${escapeHtml(serie)}" data-turma="${escapeHtml(turma)}" data-status="realizada" data-lado="A" class="flex-1 bg-slate-700 hover:bg-blue-600 text-white font-bold py-3 rounded-lg transition-all">Lado A</button>
          <button data-action="registrar-aula" data-date="${escapeHtml(dateStr)}" data-sede="${escapeHtml(sede)}" data-serie="${escapeHtml(serie)}" data-turma="${escapeHtml(turma)}" data-status="realizada" data-lado="B" class="flex-1 bg-slate-700 hover:bg-purple-600 text-white font-bold py-3 rounded-lg transition-all">Lado B</button>
          <button data-action="registrar-aula" data-date="${escapeHtml(dateStr)}" data-sede="${escapeHtml(sede)}" data-serie="${escapeHtml(serie)}" data-turma="${escapeHtml(turma)}" data-status="cancelada" data-lado="" class="flex-1 bg-slate-800 hover:bg-red-600 text-slate-400 hover:text-white font-bold py-3 rounded-lg border border-slate-600 hover:border-red-500 transition-all">🚫 Cancelar</button>
        </div>
      </div>`;
    return;
  }

  // 2. Evento / Bloqueio ativo
  const eventoAtivo = allEvents.find(ev =>
    ev.disciplina === currentLab &&
    dateStr >= ev.data_inicio && dateStr <= ev.data_fim &&
    (!ev.sede || ev.sede === sede) &&
    (!ev.serie || ev.serie === serie) &&
    (!ev.nome_turma || ev.nome_turma === turma)
  );

  if (eventoAtivo) {
    painel.innerHTML = `
      <div class="bg-amber-900/20 p-4 sm:p-6 rounded-xl border border-amber-500/30 w-full shadow-lg">
        <h4 class="text-amber-400 font-bold text-lg mb-2">Bloqueio de Calendário</h4>
        <p class="text-white text-sm">Identificamos o evento: <b>${escapeHtml(eventoAtivo.titulo)}</b>.</p>
        <p class="text-xs text-slate-400 mt-4 mb-4">Se a aula ocorreu como reposição, force o lançamento abaixo.</p>
        <div class="flex flex-col sm:flex-row gap-2 justify-center">
          <button data-action="registrar-aula" data-date="${escapeHtml(dateStr)}" data-sede="${escapeHtml(sede)}" data-serie="${escapeHtml(serie)}" data-turma="${escapeHtml(turma)}" data-status="realizada" data-lado="A" class="flex-1 bg-slate-700 hover:bg-blue-600 text-white font-bold py-3 rounded-lg transition-all">Lado A</button>
          <button data-action="registrar-aula" data-date="${escapeHtml(dateStr)}" data-sede="${escapeHtml(sede)}" data-serie="${escapeHtml(serie)}" data-turma="${escapeHtml(turma)}" data-status="realizada" data-lado="B" class="flex-1 bg-slate-700 hover:bg-purple-600 text-white font-bold py-3 rounded-lg transition-all">Lado B</button>
        </div>
      </div>`;
    return;
  }

  // 3. Projeção de linha do tempo
  const logsTurma = allClassLogs.filter(l => l.sede === sede && l.nome_turma === turma && l.disciplina === currentLab);
  const logsRealizados = logsTurma.filter(l => l.status === 'realizada' && l.data_aula < dateStr);

  let proximoLado = 'A';
  let numAula = 1;
  let msgExplicativa = "Primeira aula identificada para esta turma.";

  if (logsRealizados.length > 0) {
    logsRealizados.sort((a, b) => new Date(b.data_aula) - new Date(a.data_aula));
    const ultimoLog = logsRealizados[0];

    let dataCursor = new Date(ultimoLog.data_aula + 'T12:00:00');
    dataCursor.setDate(dataCursor.getDate() + 1);

    let ladoSimulado = ultimoLog.lado_presente;
    let countAulas = logsRealizados.length;

    while (dataCursor < dataSelecionada) {
      if (dataCursor.getDay() === horario.dia_semana) {
        const cursorStr = getLocalDateKey(dataCursor);

        const evt = allEvents.find(ev =>
          ev.disciplina === currentLab &&
          cursorStr >= ev.data_inicio && cursorStr <= ev.data_fim &&
          (!ev.sede || ev.sede === sede) &&
          (!ev.serie || ev.serie === serie) &&
          (!ev.nome_turma || ev.nome_turma === turma)
        );

        const isCanceled = logsTurma.some(l => l.data_aula === cursorStr && l.status === 'cancelada');

        if (!evt && !isCanceled) {
          ladoSimulado = ladoSimulado === 'A' ? 'B' : 'A';
          countAulas++;
        }
      }
      dataCursor.setDate(dataCursor.getDate() + 1);
    }

    proximoLado = ladoSimulado === 'A' ? 'B' : 'A';
    numAula = countAulas + 1;

    const dtUltima = ultimoLog.data_aula.split('-').reverse().join('/');
    const saltos = numAula - logsRealizados.length - 1;
    msgExplicativa = `Última aula real: Lado ${escapeHtml(ultimoLog.lado_presente)} em ${escapeHtml(dtUltima)}. ${saltos > 0 ? `Projetando ${saltos} semanas puladas...` : 'Sequência normal.'}`;
  }

  painel.innerHTML = `
    <div class="bg-slate-900 p-4 sm:p-6 rounded-xl border border-slate-700 w-full shadow-2xl relative">
      ${avisoDiaExtra}
      <div class="flex items-center justify-between mb-2">
        <h4 class="text-blue-400 font-black tracking-widest text-[10px] uppercase">Inteligência do Calendário</h4>
        <span class="bg-blue-600 text-white text-[10px] font-black px-2 py-1 rounded shadow-lg shadow-blue-900/50 shrink-0 ml-2">AULA Nº ${numAula}</span>
      </div>
      <h2 class="text-white font-bold text-2xl sm:text-3xl mb-1">Previsão: Lado <span class="${proximoLado === 'A' ? 'text-blue-400' : 'text-purple-400'}">${proximoLado}</span></h2>
      <p class="text-slate-500 text-xs italic mb-6">${msgExplicativa}</p>

      <p class="text-xs text-slate-300 font-bold mb-3 uppercase tracking-wider">Confirme a Aula de Hoje:</p>
      <div class="flex flex-col sm:flex-row gap-2 justify-center">
        <button data-action="registrar-aula" data-date="${escapeHtml(dateStr)}" data-sede="${escapeHtml(sede)}" data-serie="${escapeHtml(serie)}" data-turma="${escapeHtml(turma)}" data-status="realizada" data-lado="A"
          class="flex-1 ${proximoLado === 'A' ? 'bg-blue-600 hover:bg-blue-500 ring-4 ring-blue-500/30' : 'bg-slate-800 hover:bg-blue-600 opacity-60 hover:opacity-100 border border-slate-700'} text-white font-bold py-3 sm:py-4 rounded-xl transition-all duration-300">
          Lado A
        </button>
        <button data-action="registrar-aula" data-date="${escapeHtml(dateStr)}" data-sede="${escapeHtml(sede)}" data-serie="${escapeHtml(serie)}" data-turma="${escapeHtml(turma)}" data-status="realizada" data-lado="B"
          class="flex-1 ${proximoLado === 'B' ? 'bg-purple-600 hover:bg-purple-500 ring-4 ring-purple-500/30' : 'bg-slate-800 hover:bg-purple-600 opacity-60 hover:opacity-100 border border-slate-700'} text-white font-bold py-3 sm:py-4 rounded-xl transition-all duration-300">
          Lado B
        </button>
        <button data-action="registrar-aula" data-date="${escapeHtml(dateStr)}" data-sede="${escapeHtml(sede)}" data-serie="${escapeHtml(serie)}" data-turma="${escapeHtml(turma)}" data-status="cancelada" data-lado=""
          class="flex-1 bg-slate-800 hover:bg-red-600 text-slate-400 hover:text-white font-bold py-3 sm:py-4 rounded-xl border border-slate-700 hover:border-red-500 transition-all duration-300">
          🚫 Cancelar
        </button>
      </div>
    </div>`;
}

async function registrarAulaNoBanco(dataAula, sede, serie, turma, status, lado) {
  showLoading("Registrando no diário...");

  const payload = {
    sede,
    serie,
    nome_turma: turma,
    data_aula: dataAula,
    status,
    lado_presente: lado,
    disciplina: currentLab,
    atualizado_por: currentUser
  };

  try {
    const { data, error } = await _supabase.from('registro_diario_aulas')
      .upsert([payload], { onConflict: 'sede,serie,nome_turma,data_aula,disciplina' }).select();

    if (error) throw error;

    allClassLogs = allClassLogs.filter(l => !(l.sede === sede && l.nome_turma === turma && l.data_aula === dataAula && l.disciplina === currentLab));
    allClassLogs.push(data[0]);

    showToast("Registro efetuado!", "success");
    calcularPrevisaoTurma();
  } catch (err) {
    showToast("Erro ao registrar no banco", "error");
    console.error(err);
  } finally {
    hideLoading();
  }
}

async function saveHorarioFixo() {
  const sede = document.getElementById('cal-horario-sede').value;
  const serie = document.getElementById('cal-horario-serie').value;
  const turma = document.getElementById('cal-horario-turma').value;
  const dia = document.getElementById('cal-horario-dia').value;

  if (!sede || !serie || !turma || !dia) return showToast("Preencha todos os campos do horário", "error");

  showLoading("Salvando horário...");
  const payload = { sede, serie, nome_turma: turma, dia_semana: parseInt(dia), disciplina: currentLab };

  try {
    const { data, error } = await _supabase.from('horario_aulas')
      .upsert([payload], { onConflict: 'sede,serie,nome_turma,disciplina' }).select();

    if (error) throw error;

    allSchedules = allSchedules.filter(s => !(s.sede === sede && s.nome_turma === turma && s.disciplina === currentLab));
    allSchedules.push(data[0]);
    renderHorariosFixos();
    showToast("Horário salvo!", "success");
  } catch (err) {
    showToast("Erro ao salvar horário", "error");
  } finally {
    hideLoading();
  }
}

async function saveEventoGlobal() {
  const tipo = document.getElementById('cal-ev-tipo').value;
  const titulo = document.getElementById('cal-ev-titulo').value.trim();
  const inicio = document.getElementById('cal-ev-inicio').value;
  const fim = document.getElementById('cal-ev-fim').value;
  const sede = document.getElementById('cal-ev-sede').value;
  const serie = document.getElementById('cal-ev-serie').value;
  const turma = document.getElementById('cal-ev-turma').value;

  if (!titulo || !inicio || !fim) return showToast("Preencha título e as datas", "error");
  if (new Date(inicio) > new Date(fim)) return showToast("A data inicial não pode ser depois da final", "error");

  showLoading("Salvando evento...");
  const payload = {
    tipo,
    titulo,
    data_inicio: inicio,
    data_fim: fim,
    sede: !sede || sede === 'todos' ? null : sede,
    serie: !serie || serie === 'todos' ? null : serie,
    nome_turma: !turma || turma === 'todos' ? null : turma,
    disciplina: currentLab
  };

  try {
    const { data, error } = await _supabase.from('calendario_eventos').insert([payload]).select();
    if (error) throw error;

    allEvents.push(data[0]);
    document.getElementById('cal-ev-titulo').value = '';
    renderEventosGlobais();
    showToast("Evento cadastrado!", "success");
  } catch (err) {
    showToast("Erro ao salvar evento", "error");
  } finally {
    hideLoading();
  }
}

// =====================================================================
// 12. UTILITÁRIOS, DIAGNÓSTICO E INICIALIZAÇÃO
// =====================================================================
function formatDate(d) {
  return d.toLocaleDateString('pt-BR');
}

function closeCalendarPopup() {
  const popup = document.getElementById('calendar-popup');
  if (popup) popup.classList.add('hidden');
}

function showToast(m, t) {
  const toast = document.createElement('div');
  toast.className = `toast ${t === 'success' ? 'bg-green-600' : (t === 'error' ? 'bg-red-600' : 'bg-blue-600')}`;
  toast.innerText = m;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}

window.onload = async () => {
  initDelegatedEvents();
  try {
    const [, sessionResult] = await Promise.all([
      loadSystemConfig(),
      _supabase.auth.getSession()
    ]);

    const session = sessionResult?.data?.session;

    if (session && session.user) {
      aplicarSessaoUsuario(session.user.email);

      // Se for avaliador externo e a FETEC foi desligada, encerra a sessão
      if (!currentUser.includes('admin') && !isFetecActive) {
        await _supabase.auth.signOut();
        isAuthenticated = false;
        currentUser = null;
        showLoginScreen();
        hideLoading();
        showToast("O módulo FETEC está desativado no momento.", "info");
        return;
      }

      await refreshData();

      if (currentUser && currentUser.includes('admin')) {
        switchScreen('management');
      } else {
        renderEvaluationScreen();
      }
    } else {
      showLoginScreen();
      hideLoading();
    }
  } catch (err) {
    console.error("Erro na inicialização:", err);
    showLoginScreen();
    hideLoading();
  }
};
