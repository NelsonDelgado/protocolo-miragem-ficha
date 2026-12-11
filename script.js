// ==========================================
// CONFIGURAÇÕES E BANCO DE DADOS (FIREBASE)
// ==========================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js";
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  getDocs,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  query,
  onSnapshot,
  where,
  arrayUnion,
  writeBatch,
  updateDoc,
} from "https://www.gstatic.com/firebasejs/10.8.1/firebase-firestore.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  onAuthStateChanged,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js";

import { REGRAS } from "./regras.js?v=35";

const firebaseConfig = {
  // Dados de autenticacao firebase
  apiKey: "AIzaSyAgFIBWXG8rS0QrQLppRYK7L8saDc4apuc", // API Key
  authDomain: "protocolo-miragem.firebaseapp.com",
  projectId: "protocolo-miragem",
  storageBucket: "protocolo-miragem.firebasestorage.app",
  messagingSenderId: "809809431579",
  appId: "1:809809431579:web:1d1c36bf24f73896e1fcbe",
};

const app = initializeApp(firebaseConfig);
let db;
try {
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
    }),
  });
} catch (err) {
  console.warn("Cache offline do Firestore indisponível, a usar modo padrão:", err);
  db = getFirestore(app);
}
const auth = getAuth(app);

// ==========================================
// PWA: SERVICE WORKER E BOTÃO DE INSTALAÇÃO
// ==========================================
if (
  "serviceWorker" in navigator &&
  (window.location.protocol === "https:" ||
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1")
) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((err) => {
      console.warn("Falha ao registar Service Worker:", err);
    });
  });
}

let deferredInstallPrompt = null;
const btnInstallPwa = document.getElementById("btn-install-pwa");

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  if (btnInstallPwa) {
    btnInstallPwa.classList.remove("hidden");
  }
});

if (btnInstallPwa) {
  btnInstallPwa.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    try {
      await deferredInstallPrompt.userChoice;
    } finally {
      deferredInstallPrompt = null;
      btnInstallPwa.classList.add("hidden");
    }
  });
}

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  if (btnInstallPwa) {
    btnInstallPwa.classList.add("hidden");
  }
});

// Estado Global da Aplicação
let currentUser = null;
let currentCampaignId = null;
let isCurrentUserMaster = false;
let masterCampaignsUnsubscribe = null;
let playerCampaignsUnsubscribe = null;
let agentesUnsubscribe = null;
let campanhaDadosUnsubscribe = null;
const cacheAgentesCampanha = new Map();

function atualizarUrlEstado(campaignId, escudoAberto) {
  if (typeof window === "undefined" || !window.history) return;
  const url = new URL(window.location);
  if (campaignId) {
    url.searchParams.set("campaign", campaignId);
  } else {
    url.searchParams.delete("campaign");
  }
  if (escudoAberto) {
    url.searchParams.set("escudo", "true");
  } else {
    url.searchParams.delete("escudo");
  }
  window.history.replaceState({}, "", url);
}

function pararOuvintesCampanha() {
  if (agentesUnsubscribe) {
    agentesUnsubscribe();
    agentesUnsubscribe = null;
  }
  if (campanhaDadosUnsubscribe) {
    campanhaDadosUnsubscribe();
    campanhaDadosUnsubscribe = null;
  }
  cacheAgentesCampanha.clear();
}

// Sistema de "Debounce" para não estourar os limites gratuitos de banco de dados
let saveTimeout;
async function salvarAgenteNuvem(agente) {
  try {
    await setDoc(doc(db, "agentes", String(agente.id)), agente);
  } catch (e) {
    console.error("Erro ao salvar na nuvem:", e);
  }
}

function salvarAgenteDebounced(agente) {
  clearTimeout(saveTimeout);
  saveTimeout = setTimeout(() => {
    salvarAgenteNuvem(agente);
  }, 1500); // Salva 1,5 segundos após o usuário parar de interagir
}

// Objeto base inicializa o "Atual" igual à Base predefinida nas regras
function criarAgenteEmBranco(nomeInicial) {
  const newId = Date.now();
  return {
    id: newId,
    userId: currentUser ? currentUser.uid : "desconhecido", // Vincula a ficha ao utilizador atual
    campaignId:
      typeof currentCampaignId !== "undefined" ? currentCampaignId : null, // Vincula a ficha à campanha atual
    identidade: {
      nome: nomeInicial || "Agente Desconhecido",
      player: "",
      codinome: "",
      equipe: "",
      ocupacao: "",
      nivel: 1,
      xp: 0,
      habilidade: "",
      melhoria_pericia: "",
      habilidade_2: "",
      melhoria_pericia_2: "",
      aumento_atributo_cura: "",
      total_niveis: "",
    },
    status: { pv: 0, pv_max: 0, pd: 0, pd_max: 0, gc: 0, pv_max_mod: 0, pd_max_mod: 0 },
    atributos: {
      forca: 0,
      inteligencia: 0,
      carisma: 0,
      humanidade: 0,
      humanidade_inicial: 0,
      vigor: 0,
      corpo: 0,
      sabedoria: 0,
      agilidade: 0,
    },
    pericias: {
      // FÍSICAS
      acrobacia: 5,
      acrobacia_base: 5,
      arremessar: 20,
      arremessar_base: 20,
      atirar_leve: 0,
      atirar_leve_base: 0,
      atirar_pesada: 0,
      atirar_pesada_base: 0,
      atletismo: 15,
      atletismo_base: 15,
      escalar: 20,
      escalar_base: 20,
      fortitude: 10,
      fortitude_base: 10,
      furtividade: 20,
      furtividade_base: 20,
      luta_arma_leve: 15,
      luta_arma_leve_base: 15,
      luta_arma_pesada: 10,
      luta_arma_pesada_base: 10,
      luta_desarmado: 15,
      luta_desarmado_base: 15,
      nadar: 15,
      nadar_base: 15,
      prestidigitacao: 10,
      prestidigitacao_base: 10,
      reflexos: 0,
      reflexos_base: 0,
      sobrevivencia: 10,
      sobrevivencia_base: 10,
      iniciativa: 15,
      iniciativa_base: 15,

      // INTELECTUAIS
      dirigir: 0,
      dirigir_base: 0,
      dirigir_espec: "",
      dirigir2: 0,
      dirigir2_base: 0,
      dirigir2_espec: "",
      dirigir3: 0,
      dirigir3_base: 0,
      dirigir3_espec: "",
      atualidades: 20,
      atualidades_base: 20,
      ciencia: 0,
      ciencia_base: 0,
      ciencia_espec: "",
      ciencia2: 0,
      ciencia2_base: 0,
      ciencia2_espec: "",

      computador: 15,
      computador_base: 15,
      credito: 0,
      credito_base: 0,
      crime: 0,
      crime_base: 0,
      geografia: 5,
      geografia_base: 5,
      historia: 5,
      historia_base: 5,
      saber_veu: 0,
      saber_veu_base: 0,
      lembrar: 25,
      lembrar_base: 25,
      medicina: 1,
      medicina_base: 1,
      religiao: 5,
      religiao_base: 5,
      reparos_eletricos: 0,
      reparos_eletricos_base: 0,
      reparos_mecanicos: 0,
      reparos_mecanicos_base: 0,

      // SOCIAIS
      acalmar: 30,
      acalmar_base: 30,
      adestramento: 10,
      adestramento_base: 10,
      intuicao: 10,
      intuicao_base: 10,
      artes: 0,
      artes_base: 0,
      artes_espec: "",
      artes2: 0,
      artes2_base: 0,
      artes2_espec: "",
      artes3: 0,
      artes3_base: 0,
      artes3_espec: "",
      fama: 0,
      fama_base: 0,
      intimidacao: 15,
      intimidacao_base: 15,
      charme: 15,
      charme_base: 15,
      labia: 10,
      labia_base: 10,
      encontrar: 15,
      encontrar_base: 15,
      observar: 20,
      observar_base: 20,
      ouvir: 20,
      ouvir_base: 20,
      primeiros_socorros: 30,
      primeiros_socorros_base: 30,
      psicanalise: 10,
      psicanalise_base: 10,
      usar_veu: 0,
      usar_veu_base: 0,
      vontade: 25,
      vontade_base: 25,
    },
    perfil: {
      aparencia: "",
      foto_img: "",
      personalidade: "",
      traumas: [],
      notas: "",
    },
    recursos: {
      poupanca: "",
      salario: "",
      bens_materiais: [],
      carga_leve: "",
      carga_moderada: "",
      carga_maxima: "",
    },
    inventario: { carga: 0, peso: "", equipamentos: [], armas: [], descricao: "" },
    combate: { rd: "", defesa: "", db: "" },
    habilidades: {
      lista: [],
      transformacoes: "",
      marca: "",
      rituais: [],
      marca_img: "",
    },
  };
}

function combinarEstruturaPadrao(padrao, agente) {
  const combinado = { ...padrao, ...agente };

  Object.keys(padrao).forEach((chave) => {
    if (
      padrao[chave] &&
      typeof padrao[chave] === "object" &&
      !Array.isArray(padrao[chave])
    ) {
      combinado[chave] = {
        ...padrao[chave],
        ...(agente && agente[chave] ? agente[chave] : {}),
      };
    }
  });

  return combinado;
}

function sanitizarParaFirestore(val) {
  if (val === undefined) return null;
  if (val === null || typeof val !== "object") return val;
  if (Array.isArray(val)) {
    return val
      .map(v => (v === undefined ? null : sanitizarParaFirestore(v)))
      .filter(v => v !== undefined);
  }
  const limpo = {};
  Object.keys(val).forEach(k => {
    const v = val[k];
    if (v !== undefined) {
      limpo[k] = sanitizarParaFirestore(v);
    }
  });
  return limpo;
}

function normalizarTextoParaBusca(str) {
  if (!str) return "";
  return str.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function detectarEHealarHabilidadesFragmentadas(lista) {
  if (!Array.isArray(lista) || lista.length < 2) return null;

  let temSeparador = false;
  let itemsMesmoNomeEDesc = 0;
  let frasesQuebradas = 0;

  lista.forEach(item => {
    const nome = (item?.nome || "").trim();
    const desc = (item?.descricao || "").trim();
    if (nome.includes("---") || nome.includes("===") || nome.includes("___")) {
      temSeparador = true;
    }
    if (desc && nome.toLowerCase() === desc.toLowerCase()) {
      itemsMesmoNomeEDesc++;
    }
    if (/^[a-zà-ÿ]/.test(nome)) {
      frasesQuebradas++;
    }
  });

  const ehFragmentado = temSeparador || (itemsMesmoNomeEDesc >= 2 && itemsMesmoNomeEDesc / lista.length >= 0.4) || (frasesQuebradas >= 2);
  if (!ehFragmentado) return null;

  // Remontar o texto original unindo os fragmentos
  const linhas = lista.map(item => {
    if (typeof item === "string") return item;
    return item?.nome || item?.descricao || "";
  }).filter(Boolean);

  return linhas.join("\n");
}

function parsearHabilidadesLegadas(raw) {
  if (!raw || typeof raw !== "string") return [];

  const catalog = [...(REGRAS.habilidades || []), ...(REGRAS.poderes || [])];

  // Normalizar divisores de 3 ou mais traços, iguais ou sublinhados
  const textoComMarcadores = raw.replace(/\s*[-=_*]{3,}\s*/g, "\n@@BLOCO_SEP@@\n");
  const blocosBrutos = textoComMarcadores.split(/(?:\r?\n\s*\r?\n+)|\n?@@BLOCO_SEP@@\n?/);

  const resultado = [];

  blocosBrutos.forEach((bloco, idx) => {
    const limpo = bloco.trim();
    if (!limpo) return;

    const linhas = limpo.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (linhas.length === 0) return;

    let cabecalho = linhas[0];
    let descricao = linhas.slice(1).join(" ");

    // Se só tem uma linha e tem dois pontos: "Nome: Descrição"
    if (linhas.length === 1 && cabecalho.includes(":")) {
      const idxDoisPontos = cabecalho.indexOf(":");
      descricao = cabecalho.slice(idxDoisPontos + 1).trim();
      cabecalho = cabecalho.slice(0, idxDoisPontos).trim();
    }

    // Limpar marcadores de lista no cabeçalho (ex: "- ", "• ", "1. ")
    cabecalho = cabecalho.replace(/^[-•*]\s*/, "").replace(/^\d+[\.\-\)]\s*/, "").trim();

    // Extrair possível custo embutido no título (ex: "ARTE DO VÉU - 1 DE GC" ou "Ataque Furtivo (1 PD)")
    let custo = "-";
    let nomeHabilidade = cabecalho;

    const matchCustoParenteses = cabecalho.match(/\(([^)]*(?:PD|GC|PV|PE)[^)]*)\)/i);
    if (matchCustoParenteses) {
      custo = matchCustoParenteses[1].trim();
      nomeHabilidade = cabecalho.replace(matchCustoParenteses[0], "").trim();
    } else {
      const matchCustoTraco = cabecalho.match(/\s*[-–—:]\s*([0-9]+\s*(?:DE\s*)?(?:PD|GC|PV|PE)[^)]*)$/i);
      if (matchCustoTraco) {
        custo = matchCustoTraco[1].trim();
        nomeHabilidade = cabecalho.replace(matchCustoTraco[0], "").trim();
      }
    }

    // Tentar correspondência oficial nas REGRAS
    const nomeNorm = normalizarTextoParaBusca(nomeHabilidade);
    const oficial = catalog.find(item => {
      const itemNorm = normalizarTextoParaBusca(item.nome);
      return itemNorm === nomeNorm || (nomeNorm.length > 5 && itemNorm.includes(nomeNorm));
    });

    if (oficial) {
      const isPoder = oficial.type === "poder" || oficial.vertente !== undefined;
      resultado.push({
        id: Date.now() + idx,
        nome: oficial.nome,
        tipo: isPoder ? "poder" : "habilidade",
        categoria: oficial.categoria || "Geral",
        vertente: oficial.vertente || "Uncanny",
        custo: custo !== "-" ? custo : (oficial.custo || "-"),
        requisito: oficial.requisito || "-",
        afinidade: oficial.afinidade || "",
        afinidadeAtiva: false,
        descricao: descricao || oficial.descricao || ""
      });
    } else {
      resultado.push({
        id: Date.now() + idx,
        nome: nomeHabilidade || `Habilidade ${idx + 1}`,
        tipo: "habilidade",
        categoria: "Geral",
        custo: custo,
        requisito: "-",
        descricao: descricao || cabecalho
      });
    }
  });

  return resultado;
}

function parsearEquipamentosLegados(raw) {
  if (!raw || typeof raw !== "string") return { equipamentos: [], armas: [] };

  const catalogArmas = REGRAS.armas || [];
  const catalogGerais = [
    ...(REGRAS.equipamentosGerais || []),
    ...(REGRAS.vestimentas || []),
    ...(REGRAS.explosivos || []),
    ...(REGRAS.equipamentosVeu || [])
  ];

  const linhas = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const equipamentos = [];
  const armas = [];

  linhas.forEach((linha, idx) => {
    let texto = linha.replace(/^[-•*]\s*/, "").trim();
    if (!texto || /^[-=_*]{3,}$/.test(texto)) return;

    let qtd = 1;
    const matchQtdInicio = texto.match(/^(\d+)\s*[xX]\s+(.+)/);
    if (matchQtdInicio) {
      qtd = parseInt(matchQtdInicio[1], 10) || 1;
      texto = matchQtdInicio[2].trim();
    } else {
      const matchQtdFim = texto.match(/\s*[xX](\d+)$/);
      if (matchQtdFim) {
        qtd = parseInt(matchQtdFim[1], 10) || 1;
        texto = texto.replace(matchQtdFim[0], "").trim();
      }
    }

    let peso = 0;
    const matchPeso = texto.match(/[-–—(]\s*([0-9]+(?:[\.,][0-9]+)?)\s*k?g\s*\)?/i);
    if (matchPeso) {
      peso = parseFloat(matchPeso[1].replace(",", ".")) || 0;
      texto = texto.replace(matchPeso[0], "").trim();
    }

    texto = texto.replace(/[-–—:]$/, "").trim();

    const nomeNorm = normalizarTextoParaBusca(texto);
    const armaOficial = catalogArmas.find(a => {
      const aNorm = normalizarTextoParaBusca(a.nome);
      return aNorm === nomeNorm || (nomeNorm.length > 4 && aNorm.includes(nomeNorm));
    });

    if (armaOficial) {
      armas.push({
        id: Date.now() + idx,
        nome: armaOficial.nome,
        tipo: armaOficial.tipo || "Arma",
        categoria: armaOficial.categoria || "Geral",
        dano: armaOficial.dano || "1d6",
        critico: armaOficial.critico || "x2",
        alcance: armaOficial.alcance || "Curto",
        peso: armaOficial.peso !== undefined ? armaOficial.peso : (peso || 1),
        espaco: armaOficial.espaco || 1,
        munAtual: armaOficial.munMax || 0,
        munMax: armaOficial.munMax || 0,
        pentes: armaOficial.munMax > 0 ? 1 : 0,
        descricao: armaOficial.descricao || ""
      });
      return;
    }

    const eqOficial = catalogGerais.find(g => {
      const gNorm = normalizarTextoParaBusca(g.nome);
      return gNorm === nomeNorm || (nomeNorm.length > 4 && gNorm.includes(nomeNorm));
    });

    if (eqOficial) {
      equipamentos.push({
        id: Date.now() + idx,
        nome: eqOficial.nome,
        tipo: eqOficial.category || eqOficial.tipo || "Equipamento",
        peso: eqOficial.peso !== undefined ? eqOficial.peso : peso,
        qtd: qtd,
        espaco: eqOficial.espaco || 1,
        descricao: eqOficial.descricao || ""
      });
      return;
    }

    equipamentos.push({
      id: Date.now() + idx,
      nome: texto,
      tipo: "Equipamento",
      peso: peso,
      qtd: qtd,
      descricao: ""
    });
  });

  return { equipamentos, armas };
}

function parsearTraumasLegados(raw) {
  if (!raw || typeof raw !== "string") return [];
  const linhas = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const resultado = [];

  linhas.forEach((linha, idx) => {
    let texto = linha.replace(/^[-•*]\s*/, "").trim();
    if (!texto || /^[-=_*]{3,}$/.test(texto)) return;

    let tipo = "fobia";
    let nome = texto;
    let efeito = "";

    const matchTipo = texto.match(/^\[?(Fobia|Mania|Ferimento|Maldição|Maldicao)\]?[:\s-]+(.*)/i);
    if (matchTipo) {
      const tipoDetectado = matchTipo[1].toLowerCase();
      if (tipoDetectado.includes("mania")) tipo = "mania";
      else if (tipoDetectado.includes("ferimento")) tipo = "ferimento";
      else if (tipoDetectado.includes("maldic")) tipo = "maldicao";
      else tipo = "fobia";
      texto = matchTipo[2].trim();
    }

    if (texto.includes(":")) {
      const partes = texto.split(/:\s*(.+)/);
      nome = partes[0].trim();
      efeito = partes[1] ? partes[1].trim() : "";
    } else if (texto.includes(" - ")) {
      const partes = texto.split(/\s+-\s+(.+)/);
      nome = partes[0].trim();
      efeito = partes[1] ? partes[1].trim() : "";
    } else {
      nome = texto;
    }

    resultado.push({
      id: Date.now() + idx,
      nome: nome,
      tipo: tipo,
      efeito: efeito
    });
  });

  return resultado;
}

function parsearRituaisLegados(raw) {
  if (!raw || typeof raw !== "string") return [];
  const catalog = REGRAS.rituais || [];
  const textoComMarcadores = raw.replace(/\s*[-=_*]{3,}\s*/g, "\n@@BLOCO_SEP@@\n");
  const blocos = textoComMarcadores.split(/(?:\r?\n\s*\r?\n+)|\n?@@BLOCO_SEP@@\n?/);
  const resultado = [];

  blocos.forEach((bloco, idx) => {
    const limpo = bloco.trim();
    if (!limpo) return;
    const linhas = limpo.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (linhas.length === 0) return;

    let cabecalho = linhas[0].replace(/^[-•*]\s*/, "").trim();
    let desc = linhas.slice(1).join(" ");

    if (linhas.length === 1 && cabecalho.includes(":")) {
      const p = cabecalho.split(/:\s*(.+)/);
      cabecalho = p[0].trim();
      desc = p[1] ? p[1].trim() : "";
    }

    const nomeNorm = normalizarTextoParaBusca(cabecalho);
    const oficial = catalog.find(r => {
      const rNorm = normalizarTextoParaBusca(r.nome);
      return rNorm === nomeNorm || (nomeNorm.length > 4 && rNorm.includes(nomeNorm));
    });

    if (oficial) {
      resultado.push({
        id: Date.now() + idx,
        nome: oficial.nome,
        circulo: oficial.circulo || "1º Círculo",
        aspecto: oficial.aspecto || "Geral",
        custo: oficial.custo || "-",
        alc: oficial.alc || "-",
        target: oficial.target || "-",
        duracao: oficial.duracao || "-",
        resistencia: oficial.resistencia || "-",
        condicao: oficial.condicao || "-",
        desc: desc || oficial.desc || ""
      });
    } else {
      resultado.push({
        id: Date.now() + idx,
        nome: cabecalho || `Ritual ${idx + 1}`,
        circulo: "1º Círculo",
        aspecto: "Geral",
        custo: "-",
        alc: "-",
        target: "-",
        duracao: "-",
        resistencia: "-",
        condicao: "-",
        desc: desc || cabecalho
      });
    }
  });

  return resultado;
}

function normalizarAgente(agente) {
  const nome = agente && agente.identidade ? agente.identidade.nome : "";
  const combinado = combinarEstruturaPadrao(criarAgenteEmBranco(nome), agente || {});

  // Preservar texto_antigo já existente na ficha para não perder dados originais
  if (agente?.habilidades?.texto_antigo) combinado.habilidades.texto_antigo = agente.habilidades.texto_antigo;
  if (agente?.inventario?.texto_antigo) combinado.inventario.texto_antigo = agente.inventario.texto_antigo;
  if (agente?.perfil?.traumas_antigo) combinado.perfil.traumas_antigo = agente.perfil.traumas_antigo;
  if (agente?.habilidades?.rituais_antigo) combinado.habilidades.rituais_antigo = agente.habilidades.rituais_antigo;
  if (agente?.recursos?.bens_antigo) combinado.recursos.bens_antigo = agente.recursos.bens_antigo;

  // Normalização de status e preservação inteligente de PV/PD Máximo
  if (!combinado.status) combinado.status = {};

  const vigNorm = parseInt(combinado.atributos?.vigor) || 0;
  const corNorm = parseInt(combinado.atributos?.corpo) || 0;
  const basePvNorm = Math.floor((vigNorm + corNorm) / 5);

  if (combinado.status.pv_max !== undefined && combinado.status.pv_max !== null && Number(combinado.status.pv_max) > 0) {
    if (combinado.status.pv_max_mod === undefined || combinado.status.pv_max_mod === null) {
      combinado.status.pv_max_mod = Number(combinado.status.pv_max) - basePvNorm;
    }
  } else {
    if (combinado.status.pv_max_mod === undefined || combinado.status.pv_max_mod === null) {
      combinado.status.pv_max_mod = 0;
    }
  }
  if (basePvNorm > 1 && combinado.status.pv_max_mod === (1 - basePvNorm)) {
    combinado.status.pv_max_mod = 0;
  }

  const intNorm = parseInt(combinado.atributos?.inteligencia) || 0;
  const sabNorm = parseInt(combinado.atributos?.sabedoria) || 0;
  const basePdNorm = Math.floor((intNorm + sabNorm) / 5);

  if (combinado.status.pd_max !== undefined && combinado.status.pd_max !== null && Number(combinado.status.pd_max) > 0) {
    if (combinado.status.pd_max_mod === undefined || combinado.status.pd_max_mod === null) {
      combinado.status.pd_max_mod = Number(combinado.status.pd_max) - basePdNorm;
    }
  } else {
    if (combinado.status.pd_max_mod === undefined || combinado.status.pd_max_mod === null) {
      combinado.status.pd_max_mod = 0;
    }
  }
  if (basePdNorm > 1 && combinado.status.pd_max_mod === (1 - basePdNorm)) {
    combinado.status.pd_max_mod = 0;
  }

  // 1. Traumas Clínicos (Fobias, Manias, Ferimentos, Maldições)
  if (typeof combinado.perfil?.traumas === "string") {
    const raw = combinado.perfil.traumas.trim();
    if (!combinado.perfil.traumas_antigo) combinado.perfil.traumas_antigo = raw;
    combinado.perfil.traumas = parsearTraumasLegados(raw);
  } else if (Array.isArray(combinado.perfil?.traumas)) {
    if (combinado.perfil.traumas.some(t => typeof t === "string")) {
      const raw = combinado.perfil.traumas.map(t => typeof t === "string" ? t : (t.nome + ": " + t.efeito)).join("\n");
      if (!combinado.perfil.traumas_antigo) combinado.perfil.traumas_antigo = raw;
      combinado.perfil.traumas = parsearTraumasLegados(raw);
    }
  } else {
    combinado.perfil.traumas = [];
  }

  // 2. Habilidades e Poderes
  if (typeof combinado.habilidades?.lista === "string") {
    const raw = combinado.habilidades.lista.trim();
    if (!combinado.habilidades.texto_antigo) combinado.habilidades.texto_antigo = raw;
    combinado.habilidades.lista = parsearHabilidadesLegadas(raw);
  } else if (Array.isArray(combinado.habilidades?.lista)) {
    // Detectar se a lista está fragmentada pelo bug anterior
    const rawHeal = detectarEHealarHabilidadesFragmentadas(combinado.habilidades.lista);
    if (rawHeal) {
      if (!combinado.habilidades.texto_antigo) combinado.habilidades.texto_antigo = rawHeal;
      combinado.habilidades.lista = parsearHabilidadesLegadas(rawHeal);
    } else {
      // Lista saudável de objetos
      combinado.habilidades.lista = combinado.habilidades.lista.map(h => {
        if (typeof h === "string") {
          return { id: Date.now(), nome: h, tipo: "habilidade", categoria: "Geral", custo: "-", requisito: "-", descricao: h };
        }
        if (h && typeof h === "object") {
          if (h.tipo === "poder") h.afinidadeAtiva = !!h.afinidadeAtiva;
        }
        return h;
      });
    }
  } else {
    combinado.habilidades.lista = [];
  }

  // 3. Rituais
  if (typeof combinado.habilidades?.rituais === "string") {
    const raw = combinado.habilidades.rituais.trim();
    if (!combinado.habilidades.rituais_antigo) combinado.habilidades.rituais_antigo = raw;
    combinado.habilidades.rituais = parsearRituaisLegados(raw);
  } else if (Array.isArray(combinado.habilidades?.rituais)) {
    if (combinado.habilidades.rituais.some(r => typeof r === "string")) {
      const raw = combinado.habilidades.rituais.map(r => typeof r === "string" ? r : (r.nome + ": " + (r.desc || ""))).join("\n");
      if (!combinado.habilidades.rituais_antigo) combinado.habilidades.rituais_antigo = raw;
      combinado.habilidades.rituais = parsearRituaisLegados(raw);
    }
  } else {
    combinado.habilidades.rituais = [];
  }

  // 4. Inventário, Armas e Equipamentos
  if (!combinado.inventario || typeof combinado.inventario !== "object") {
    combinado.inventario = { carga: 0, peso: "", equipamentos: [], armas: [], descricao: "" };
  }
  if (!Array.isArray(combinado.inventario.armas)) {
    combinado.inventario.armas = [];
  }

  if (typeof combinado.inventario.equipamentos === "string") {
    const raw = combinado.inventario.equipamentos.trim();
    if (!combinado.inventario.texto_antigo) combinado.inventario.texto_antigo = raw;
    const { equipamentos, armas } = parsearEquipamentosLegados(raw);
    combinado.inventario.equipamentos = equipamentos;
    if (armas.length > 0 && combinado.inventario.armas.length === 0) {
      combinado.inventario.armas = armas;
    }
  } else if (!Array.isArray(combinado.inventario.equipamentos)) {
    combinado.inventario.equipamentos = [];
  }

  // Migrar armas antigas da lista de equipamentos apenas se armas estiver vazio
  if (combinado.inventario.armas.length === 0 && combinado.inventario.equipamentos.length > 0) {
    const equipamentosNaoArmas = [];
    combinado.inventario.equipamentos.forEach(item => {
      const isArma = item.tipo && (
        item.tipo.toLowerCase().includes("cc") ||
        item.tipo.toLowerCase().includes("dist") ||
        item.tipo.toLowerCase().includes("arma") ||
        item.tipo.toLowerCase().includes("corpo") ||
        item.categoria?.toLowerCase().includes("arma")
      );
      if (isArma) {
        if (item.pentes === undefined) item.pentes = (item.munMax > 0 ? 1 : 0);
        combinado.inventario.armas.push(item);
      } else {
        equipamentosNaoArmas.push(item);
      }
    });
    combinado.inventario.equipamentos = equipamentosNaoArmas;
  } else if (combinado.inventario.armas.length > 0) {
    // Se armas já possui itens, limpamos qualquer arma duplicada que sobrou em equipamentos
    combinado.inventario.equipamentos = combinado.inventario.equipamentos.filter(item => {
      const isArma = item.tipo && (
        item.tipo.toLowerCase().includes("cc") ||
        item.tipo.toLowerCase().includes("dist") ||
        item.tipo.toLowerCase().includes("arma") ||
        item.tipo.toLowerCase().includes("corpo") ||
        item.categoria?.toLowerCase().includes("arma")
      );
      return !isArma;
    });
  }

  // Deduplicar armas por ID para limpar duplicatas indesejadas
  const armasIds = new Set();
  combinado.inventario.armas = combinado.inventario.armas.filter(arma => {
    const key = arma.id ? String(arma.id) : (arma.nome + "_" + arma.tipo);
    if (armasIds.has(key)) return false;
    armasIds.add(key);
    if (arma.pentes === undefined) arma.pentes = (arma.munMax > 0 ? 1 : 0);
    return true;
  });

  // 5. Bens Materiais (Moradias e Veículos)
  if (!combinado.recursos || typeof combinado.recursos !== "object") {
    combinado.recursos = { poupanca: "", salario: "", bens_materiais: [] };
  }
  if (typeof combinado.recursos.bens_materiais === "string") {
    const raw = combinado.recursos.bens_materiais.trim();
    if (!combinado.recursos.bens_antigo) combinado.recursos.bens_antigo = raw;
    if (raw) {
      const linhas = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      combinado.recursos.bens_materiais = linhas.map((linha, idx) => ({
        id: Date.now() + idx,
        nome: linha,
        tipo: "moradia",
        preco: 0,
        upgrades: []
      }));
    } else {
      combinado.recursos.bens_materiais = [];
    }
  } else if (!Array.isArray(combinado.recursos.bens_materiais)) {
    combinado.recursos.bens_materiais = [];
  }

  return combinado;
}

// ==========================================
// MÓDULO 0: AUTENTICAÇÃO E CONTROLE DE VIEW
// ==========================================
const loginView = document.getElementById("login-view");
const dashboardView = document.getElementById("dashboard-view");
const btnLogin = document.getElementById("btn-login");
const btnLogout = document.getElementById("btn-logout");
const userEmailEl = document.getElementById("user-email");

async function migrarDadosAntigosParaFirebase() {
  // Desativado para evitar o uso de localStorage
  return;
}

if (loginView) {
  // Observador do estado de autenticação
  onAuthStateChanged(auth, async (user) => {
    if (user) {
      currentUser = user;
      loginView.classList.add("hidden");
      dashboardView.classList.remove("hidden");
      userEmailEl.textContent = user.displayName || user.email;

      // Corre o migrador primeiro, e só depois liga os ouvintes da campanha
      await migrarDadosAntigosParaFirebase();
      setupCampaignListeners();

      // Restaura o estado a partir da URL se a página foi atualizada (refresh)
      const urlParams = new URLSearchParams(window.location.search);
      const urlCampaignId = urlParams.get("campaign");
      const urlEscudo = urlParams.get("escudo") === "true";

      if (urlCampaignId) {
        try {
          const campSnap = await getDoc(doc(db, "campaigns", urlCampaignId));
          if (campSnap.exists()) {
            const campData = campSnap.data();
            const isMaster = campData.masterId === user.uid;
            const isPlayer =
              Array.isArray(campData.playerIds) &&
              campData.playerIds.includes(user.uid);

            if (isMaster || isPlayer) {
              if (window.abrirCampanha) {
                window.abrirCampanha(urlCampaignId, isMaster);
              }
              if (isMaster && urlEscudo && window.abrirEscudoMestre) {
                window.abrirEscudoMestre();
              }
            } else {
              atualizarUrlEstado(null, false);
            }
          } else {
            atualizarUrlEstado(null, false);
          }
        } catch (e) {
          console.error("Erro ao restaurar campanha da URL:", e);
          atualizarUrlEstado(null, false);
        }
      }
    } else {
      currentUser = null;
      loginView.classList.remove("hidden");
      dashboardView.classList.add("hidden");
      pararOuvintesCampanha();
      unsubscribeCampaignListeners();
      atualizarUrlEstado(null, false);
    }
  });

  // Trata retorno de login por redirecionamento (fallback mobile/PWA)
  getRedirectResult(auth).catch((error) => {
    console.error("Erro no retorno da autenticação:", error);
  });

  // Evento de Login
  btnLogin.addEventListener("click", async () => {
    const provider = new GoogleAuthProvider();
    try {
      await signInWithPopup(auth, provider);
    } catch (error) {
      if (
        error?.code === "auth/popup-blocked" ||
        error?.code === "auth/operation-not-supported-in-this-environment"
      ) {
        try {
          await signInWithRedirect(auth, provider);
          return;
        } catch (redirectErr) {
          console.error("Erro na autenticação por redirecionamento:", redirectErr);
        }
      } else if (
        error?.code === "auth/popup-closed-by-user" ||
        error?.code === "auth/cancelled-popup-request"
      ) {
        return;
      }
      console.error("Erro na autenticação:", error);
      alert("Falha ao fazer login. Verifique a ligação e tente novamente.");
    }
  });

  // Evento de Logout
  btnLogout.addEventListener("click", async () => {
    await signOut(auth);
  });
}

// ==========================================
// MÓDULO 1: DASHBOARD DE CAMPANHAS
// ==========================================
const campaignDashboard = document.getElementById("campaign-dashboard");
const agentsView = document.getElementById("agents-view");
const campaignListDiv = document.getElementById("campaign-list");
const btnCreateCampaign = document.getElementById("btn-create-campaign");
const inputCampaignName = document.getElementById("input-campaign-name");
const btnJoinCampaign = document.getElementById("btn-join-campaign");
const inputCampaignCode = document.getElementById("input-campaign-code");
const btnBackToCampaigns = document.getElementById("btn-back-to-campaigns");

// Funcões Globais para Campanhas
function unsubscribeCampaignListeners() {
  if (masterCampaignsUnsubscribe) {
    masterCampaignsUnsubscribe();
    masterCampaignsUnsubscribe = null;
  }
  if (playerCampaignsUnsubscribe) {
    playerCampaignsUnsubscribe();
    playerCampaignsUnsubscribe = null;
  }
  if (campaignListDiv) campaignListDiv.innerHTML = "";
}

function setupCampaignListeners() {
  if (!currentUser || !campaignListDiv) return;
  unsubscribeCampaignListeners(); // Garante que não haja ouvintes duplicados

  campaignListDiv.innerHTML = `<p style="color:#aaa; text-align:center;">A procurar campanhas...</p>`;
  const campaigns = new Map();

  function renderCampaignList() {
    if (campaigns.size === 0) {
      campaignListDiv.innerHTML = `<p style="color:#aaa; text-align:center;">Nenhuma campanha encontrada.</p>`;
      return;
    }

    campaignListDiv.innerHTML = "";
    // Ordena as campanhas por nome para uma exibição consistente
    const sortedCampaigns = [...campaigns.entries()].sort((a, b) =>
      a[1].name.localeCompare(b[1].name),
    );

    sortedCampaigns.forEach(([id, data]) => {
      const campaignEl = document.createElement("div");
      campaignEl.className = "agent-wrapper";
      const masterBadge = data.isMaster
        ? '<span style="color:gold;font-size:12px;">[MESTRE]</span>'
        : "";
      const deleteBtn = data.isMaster
        ? `<button class="agent-delete-btn" onclick="deletarCampanha('${id}')" style="margin-top: 5px;">Apagar</button>`
        : "";
      campaignEl.innerHTML = `
          <button class="agent-center-btn" onclick="abrirCampanha('${id}', ${data.isMaster})">
            ${data.name} ${masterBadge}
          </button>
          <small style="color:#777; margin-top: 5px;">Código: ${id}</small>
          ${deleteBtn}
        `;
      campaignListDiv.appendChild(campaignEl);
    });
  }

  // Query para campanhas onde o utilizador é Mestre
  const masterQuery = query(
    collection(db, "campaigns"),
    where("masterId", "==", currentUser.uid),
  );
  masterCampaignsUnsubscribe = onSnapshot(
    masterQuery,
    (snapshot) => {
      snapshot.docChanges().forEach((change) => {
        if (change.type === "removed") {
          campaigns.delete(change.doc.id);
        } else {
          campaigns.set(change.doc.id, {
            ...change.doc.data(),
            isMaster: true,
          });
        }
      });
      renderCampaignList();
    },
    (error) => {
      console.error("Erro ao procurar campanhas Mestre:", error);
      campaignListDiv.innerHTML = `<p style="color:red; text-align:center;">Erro ao conectar. Verifique as regras do Firebase.</p>`;
    },
  );

  // Query para campanhas onde o utilizador é Jogador
  const playerQuery = query(
    collection(db, "campaigns"),
    where("playerIds", "array-contains", currentUser.uid),
  );
  playerCampaignsUnsubscribe = onSnapshot(
    playerQuery,
    (snapshot) => {
      snapshot.docChanges().forEach((change) => {
        if (change.type === "removed") {
          campaigns.delete(change.doc.id);
        } else {
          // Adiciona apenas se já não estiver na lista como Mestre (evita duplicados)
          if (!campaigns.has(change.doc.id)) {
            campaigns.set(change.doc.id, {
              ...change.doc.data(),
              isMaster: false,
            });
          }
        }
      });
      renderCampaignList();
    },
    (error) => {
      console.error("Erro ao procurar campanhas Jogador:", error);
    },
  );
}

if (campaignDashboard) {
  btnCreateCampaign.addEventListener("click", async () => {
    const name = inputCampaignName.value.trim();
    if (!name) return alert("Dê um nome à campanha.");

    // Gera um código de 6 caracteres para a campanha
    const campaignId = Math.random().toString(36).substring(2, 8).toUpperCase();

    await setDoc(doc(db, "campaigns", campaignId), {
      name: name,
      masterId: currentUser.uid,
      playerIds: [],
    });

    inputCampaignName.value = "";
  });

  btnJoinCampaign.addEventListener("click", async () => {
    const code = inputCampaignCode.value.trim().toUpperCase();
    if (!code) return alert("Insira um código de campanha.");

    // Dá feedback visual de que está a carregar
    btnJoinCampaign.innerText = "A entrar...";
    btnJoinCampaign.disabled = true;

    try {
      const campaignRef = doc(db, "campaigns", code);

      // Ao invés de ler (o que é bloqueado), tentamos forçar a atualização direta.
      // Se a campanha não existir ou a regra barrar, cairá direto no catch abaixo.
      await updateDoc(campaignRef, { playerIds: arrayUnion(currentUser.uid) });

      alert("Entrou na campanha com sucesso!");
      inputCampaignCode.value = "";
    } catch (error) {
      console.error("Erro ao entrar:", error);
      alert(
        "Erro! Verifique se o código está correto (ou se já faz parte desta campanha).",
      );
    } finally {
      btnJoinCampaign.innerText = "Entrar na Campanha";
      btnJoinCampaign.disabled = false;
    }
  });

  btnBackToCampaigns.addEventListener("click", () => {
    pararOuvintesCampanha();
    if (window.fecharEscudoMestre) window.fecharEscudoMestre();
    agentsView.classList.add("hidden");
    campaignDashboard.classList.remove("hidden");
    currentCampaignId = null;
    isCurrentUserMaster = false;
    atualizarUrlEstado(null, false);
  });

  window.abrirCampanha = (campaignId, isMaster) => {
    currentCampaignId = campaignId;
    isCurrentUserMaster = isMaster;
    if (agentsView) agentsView.classList.remove("hidden");
    if (campaignDashboard) campaignDashboard.classList.add("hidden");
    atualizarUrlEstado(campaignId, false);
    iniciarOuvinteAgentes();
    if (isMaster) {
      iniciarOuvinteDadosCampanha();
    }
  };

  window.deletarCampanha = async (campaignId) => {
    if (
      confirm(
        "Tem a certeza que deseja apagar esta campanha? Todos os jogadores perderão o acesso.",
      )
    ) {
      try {
        await deleteDoc(doc(db, "campaigns", String(campaignId)));
      } catch (error) {
        console.error("Erro ao apagar campanha:", error);
        alert("Erro ao apagar campanha. Verifique as permissões.");
      }
    }
  };
}

// ==========================================
// MÓDULO 2: LISTA DE AGENTES (DENTRO DA CAMPANHA)
// ==========================================
const listaDiv = document.getElementById("lista-personagens");
const btnNovo = document.getElementById("btn-novo-personagem");
const inputNovoNome = document.getElementById("input-novo-nome");
const btnEscudoMestre = document.getElementById("btn-escudo-mestre");
const escudoMestreOverlay = document.getElementById("escudo-mestre-overlay");
const btnCloseEscudo = document.getElementById("btn-close-escudo");
const escudoMestreContent = document.getElementById("escudo-mestre-content");

if (btnEscudoMestre && escudoMestreOverlay && btnCloseEscudo) {
  window.abrirEscudoMestre = () => {
    if (!isCurrentUserMaster) return;
    escudoMestreOverlay.classList.remove("hidden");
    atualizarUrlEstado(currentCampaignId, true);
  };

  window.fecharEscudoMestre = () => {
    escudoMestreOverlay.classList.add("hidden");
    const sucessosModal = document.getElementById("escudo-sucessos-modal");
    const notasModal = document.getElementById("escudo-notas-modal");
    if (sucessosModal) sucessosModal.classList.add("hidden");
    if (notasModal) notasModal.classList.add("hidden");
    if (currentCampaignId) {
      atualizarUrlEstado(currentCampaignId, false);
    }
  };

  btnEscudoMestre.addEventListener("click", () => {
    window.abrirEscudoMestre();
  });
  btnCloseEscudo.addEventListener("click", () => {
    window.fecharEscudoMestre();
  });

  // Configuração dos Sub-Modais (Tabela de Sucessos e Notas)
  const btnShowSucessos = document.getElementById("btn-show-sucessos");
  const btnCloseSucessos = document.getElementById("btn-close-sucessos");
  const btnShowNotas = document.getElementById("btn-show-notas");
  const btnCloseNotas = document.getElementById("btn-close-notas");
  const sucessosModal = document.getElementById("escudo-sucessos-modal");
  const notasModal = document.getElementById("escudo-notas-modal");

  if (btnShowSucessos && sucessosModal) {
    btnShowSucessos.addEventListener("click", () => {
      sucessosModal.classList.remove("hidden");
      desenharTabelaSucessosEscudo();
    });
  }
  if (btnCloseSucessos && sucessosModal) {
    btnCloseSucessos.addEventListener("click", () => {
      sucessosModal.classList.add("hidden");
    });
  }

  if (btnShowNotas && notasModal) {
    btnShowNotas.addEventListener("click", () => {
      notasModal.classList.remove("hidden");
    });
  }
  if (btnCloseNotas && notasModal) {
    btnCloseNotas.addEventListener("click", () => {
      notasModal.classList.add("hidden");
    });
  }
}

function desenharTabelaSucessosEscudo() {
  const tabelaDiv = document.getElementById("escudo-tabela-sucessos");
  if (!tabelaDiv || tabelaDiv.children.length > 0) return; // Já desenhada

  let html = '<table class="success-table"><thead><tr><th class="axis">V \\ R</th>';
  for (let r = 1; r <= 20; r++) html += `<th class="axis">${r}</th>`;
  html += "</tr></thead><tbody>";
  for (let v = 1; v <= 20; v++) {
    html += `<tr><th class="axis">${v}</th>`;
    for (let r = 1; r <= 20; r++) {
      const fc = (v < 10 && r >= 19) || (v >= 10 && r === 20);
      let c = "success-falha",
        l = "F";
      if (fc) {
        c = "success-critica";
        l = "C";
      } else if (r <= Math.floor(v / 5)) {
        c = "success-extremo";
        l = "E";
      } else if (r <= Math.floor(v / 2)) {
        c = "success-bom";
        l = "B";
      } else if (r <= v) {
        c = "success-normal";
        l = "S";
      }
      html += `<td class="${c}">${l}</td>`;
    }
    html += `</tr>`;
  }
  html += "</tbody></table>";
  tabelaDiv.innerHTML = html;
}

function iniciarOuvinteDadosCampanha() {
  if (!currentCampaignId) return;
  if (campanhaDadosUnsubscribe) {
    campanhaDadosUnsubscribe();
    campanhaDadosUnsubscribe = null;
  }

  const iniciativaTextarea = document.getElementById("escudo-mestre-iniciativa");
  const notasTextarea = document.getElementById("escudo-mestre-notas");

  if (iniciativaTextarea) {
    let timeoutSalvarIniciativa;
    iniciativaTextarea.oninput = (e) => {
      clearTimeout(timeoutSalvarIniciativa);
      const val = e.target.value;
      timeoutSalvarIniciativa = setTimeout(async () => {
        if (!currentCampaignId) return;
        try {
          await updateDoc(doc(db, "campaigns", currentCampaignId), {
            iniciativaMestre: val,
          });
        } catch (error) {
          console.error("Erro ao salvar iniciativa no Firebase:", error);
        }
      }, 1000);
    };
  }

  if (notasTextarea) {
    let timeoutSalvarNotas;
    notasTextarea.oninput = (e) => {
      clearTimeout(timeoutSalvarNotas);
      const val = e.target.value;
      timeoutSalvarNotas = setTimeout(async () => {
        if (!currentCampaignId) return;
        try {
          await updateDoc(doc(db, "campaigns", currentCampaignId), {
            notasMestre: val,
          });
        } catch (error) {
          console.error("Erro ao salvar notas no Firebase:", error);
        }
      }, 1000);
    };
  }

  campanhaDadosUnsubscribe = onSnapshot(
    doc(db, "campaigns", currentCampaignId),
    (docSnap) => {
      if (!docSnap.exists()) return;
      const data = docSnap.data();

      if (iniciativaTextarea && document.activeElement !== iniciativaTextarea) {
        iniciativaTextarea.value = data.iniciativaMestre || "";
      }
      if (notasTextarea && document.activeElement !== notasTextarea) {
        notasTextarea.value = data.notasMestre || "";
      }
    },
    (error) => {
      console.error("Erro no ouvinte de dados da campanha:", error);
    },
  );
}

function iniciarOuvinteAgentes() {
  if (!currentCampaignId || !listaDiv) return;
  if (agentesUnsubscribe) {
    agentesUnsubscribe();
    agentesUnsubscribe = null;
  }

  listaDiv.innerHTML = `<p style="color:#aaa; text-align:center;">A carregar agentes...</p>`;

  const q = query(
    collection(db, "agentes"),
    where("campaignId", "==", currentCampaignId),
  );

  agentesUnsubscribe = onSnapshot(
    q,
    (snapshot) => {
      cacheAgentesCampanha.clear();
      snapshot.forEach((docSnap) => {
        cacheAgentesCampanha.set(docSnap.id, {
          docId: docSnap.id,
          ...docSnap.data(),
        });
      });
      renderizarUiAgentes();
    },
    (error) => {
      console.error("Erro ao carregar lista de agentes em tempo real:", error);
      listaDiv.innerHTML = `<p style="color:red; text-align:center;">Erro de permissões ao carregar fichas.</p>`;
    },
  );
}

function renderizarUiAgentes() {
  if (!listaDiv) return;

  if (btnEscudoMestre) {
    if (isCurrentUserMaster) btnEscudoMestre.classList.remove("hidden");
    else btnEscudoMestre.classList.add("hidden");
  }

  if (cacheAgentesCampanha.size === 0) {
    listaDiv.className = "agents-grid";
    listaDiv.innerHTML = `<p style="color:#aaa; text-align:center;">Nenhum agente registrado nesta campanha.</p>`;
    if (escudoMestreContent) {
      escudoMestreContent.innerHTML = `<p style="color:#aaa; text-align:center; width:100%;">Nenhum agente registrado nesta campanha.</p>`;
    }
    return;
  }

  // 1. Renderiza lista de agentes normal na tela da campanha apenas quando necessário
  const existingAgentCards = listaDiv.querySelectorAll(".agent-card");
  let needsListaRerender = existingAgentCards.length !== cacheAgentesCampanha.size;
  if (!needsListaRerender) {
    for (const [docId] of cacheAgentesCampanha) {
      if (!document.getElementById(`agent-card-item-${docId}`)) {
        needsListaRerender = true;
        break;
      }
    }
  }

  if (needsListaRerender) {
    listaDiv.className = "agents-grid";
    listaDiv.innerHTML = "";

    cacheAgentesCampanha.forEach((agente, agenteDocId) => {
      const wrapper = document.createElement("div");
      wrapper.className = "agent-card";
      wrapper.id = `agent-card-item-${agenteDocId}`;

      const isOwner = currentUser && agente.userId === currentUser.uid;
      const canEdit = isOwner || isCurrentUserMaster;

      const fotoHtml =
        agente.perfil && agente.perfil.foto_img
          ? `<img src="${agente.perfil.foto_img}" alt="Foto de ${agente.identidade ? agente.identidade.nome : 'Agente'}">`
          : `<div style="color: #666; font-size: 11px; text-transform: uppercase; text-align: center; padding: 10px;">Sem Foto</div>`;

      const deleteButtonHtml = canEdit
        ? `<button class="agent-card-settings" onclick="deletarPersonagem('${agenteDocId}')" title="Apagar Agente">⚙️</button>`
        : "";

      const acessarButtonHtml = canEdit
        ? `<button class="agent-card-btn" onclick="abrirFicha('${agenteDocId}', true)">Acessar Ficha</button>`
        : `<button class="agent-card-btn" style="background: #444; color: #888; cursor: not-allowed;" disabled title="Acesso Restrito">Ficha Privada</button>`;

      const dataReg =
        agente.id && !isNaN(Number(agente.id))
          ? new Date(Number(agente.id)).toLocaleDateString("pt-BR")
          : "Data indisponível";

      wrapper.innerHTML = `
          <div class="agent-card-left">${fotoHtml}</div>
          <div class="agent-card-right">
            ${deleteButtonHtml}
            <h4 class="agent-card-name">${agente.identidade?.nome || "Desconhecido"}</h4>
            <p class="agent-card-role">${agente.identidade?.ocupacao || "Sem Ocupação"}</p>
            <p class="agent-card-date">Registrado em ${dataReg}</p>
            <div class="simple-card-actions">
              ${acessarButtonHtml}
            </div>
          </div>
        `;
      listaDiv.appendChild(wrapper);
    });
  }

  // 2. Renderiza os cartões dentro do Escudo do Mestre
  if (escudoMestreContent) {
    if (!isCurrentUserMaster) {
      escudoMestreContent.innerHTML = "";
      return;
    }

    // Remove cartões de agentes removidos
    const existingMasterCards = escudoMestreContent.querySelectorAll(".master-card");
    existingMasterCards.forEach((card) => {
      const cardDocId = card.id.replace("master-card-", "");
      if (!cacheAgentesCampanha.has(cardDocId)) {
        card.remove();
      }
    });

    cacheAgentesCampanha.forEach((agente, agenteDocId) => {
      const attr = agente.atributos || {};
      const st = agente.status || {};
      const ident = agente.identidade || {};
      const comb = agente.combate || {};

      const maxValPv = Number(st.pv_max) || 0;
      const pvMax = maxValPv > 0 ? maxValPv : 1;
      const pvCurrent = Number(st.pv) || 0;
      const pvPerc = Math.min(100, Math.max(0, (pvCurrent / pvMax) * 100));
      const isPvOver = maxValPv > 0 && pvCurrent > maxValPv;
      const pvOverText = isPvOver
        ? ` <span style="color:#ffd700; font-size:11px; text-shadow:0 0 3px #000;">(+${pvCurrent - maxValPv})</span>`
        : "";

      const maxValPd = Number(st.pd_max) || 0;
      const pdMax = maxValPd > 0 ? maxValPd : 1;
      const pdCurrent = Number(st.pd) || 0;
      const pdPerc = Math.min(100, Math.max(0, (pdCurrent / pdMax) * 100));
      const isPdOver = maxValPd > 0 && pdCurrent > maxValPd;
      const pdOverText = isPdOver
        ? ` <span style="color:#00ffff; font-size:11px; text-shadow:0 0 3px #000;">(+${pdCurrent - maxValPd})</span>`
        : "";

      let masterCard = document.getElementById(`master-card-${agenteDocId}`);

      if (masterCard) {
        // Atualiza in-place para não destruir o DOM nem congelar o browser
        const pvFill = masterCard.querySelector(".pv-fill");
        if (pvFill) {
          pvFill.style.width = `${pvPerc}%`;
          if (isPvOver) pvFill.classList.add("pv-overheal");
          else pvFill.classList.remove("pv-overheal");
        }
        const pvText = masterCard.querySelector(".mc-bar-text-pv");
        if (pvText) {
          pvText.innerHTML = `${pvCurrent} / ${st.pv_max || 0}${pvOverText}`;
        }
        const pvInput = masterCard.querySelector(`#mc-input-pv-${agenteDocId}`);
        if (pvInput && document.activeElement !== pvInput) {
          pvInput.value = pvCurrent;
        }

        const pdFill = masterCard.querySelector(".pd-fill");
        if (pdFill) {
          pdFill.style.width = `${pdPerc}%`;
          if (isPdOver) pdFill.classList.add("pd-overheal");
          else pdFill.classList.remove("pd-overheal");
        }
        const pdText = masterCard.querySelector(".mc-bar-text-pd");
        if (pdText) {
          pdText.innerHTML = `${pdCurrent} / ${st.pd_max || 0}${pdOverText}`;
        }
        const pdInput = masterCard.querySelector(`#mc-input-pd-${agenteDocId}`);
        if (pdInput && document.activeElement !== pdInput) {
          pdInput.value = pdCurrent;
        }
        // Atualiza Defesa, RD e DB em tempo real!
        const defesaEl = masterCard.querySelector(".mc-val-defesa");
        if (defesaEl) {
          defesaEl.textContent = comb.defesa !== undefined && comb.defesa !== "" ? comb.defesa : 0;
        }
        const rdEl = masterCard.querySelector(".mc-val-rd");
        if (rdEl) {
          rdEl.textContent = comb.rd !== undefined && comb.rd !== "" ? comb.rd : 0;
        }
        const dbEl = masterCard.querySelector(".mc-val-db");
        if (dbEl) {
          dbEl.textContent = comb.db !== undefined && comb.db !== "" ? comb.db : 0;
        }

        // Atualiza Atributos em tempo real!
        const attrAgi = masterCard.querySelector(".mc-attr-agi");
        if (attrAgi) attrAgi.textContent = attr.agilidade || 0;
        const attrFor = masterCard.querySelector(".mc-attr-for");
        if (attrFor) attrFor.textContent = attr.forca || 0;
        const attrInt = masterCard.querySelector(".mc-attr-int");
        if (attrInt) attrInt.textContent = attr.inteligencia || 0;
        const attrVig = masterCard.querySelector(".mc-attr-vig");
        if (attrVig) attrVig.textContent = attr.vigor || 0;
        const attrCor = masterCard.querySelector(".mc-attr-cor");
        if (attrCor) attrCor.textContent = attr.corpo || 0;
        const attrCar = masterCard.querySelector(".mc-attr-car");
        if (attrCar) attrCar.textContent = attr.carisma || 0;
        const attrSab = masterCard.querySelector(".mc-attr-sab");
        if (attrSab) attrSab.textContent = attr.sabedoria || 0;

        // Atualiza Dados de Cabeçalho em tempo real!
        const nameEl = masterCard.querySelector(".mc-name");
        if (nameEl) nameEl.textContent = ident.nome || "Desconhecido";
        const roleEl = masterCard.querySelector(".mc-role");
        if (roleEl) roleEl.textContent = ident.ocupacao || "Sem Ocupação";
        const levelEl = masterCard.querySelector(".mc-level");
        if (levelEl) levelEl.textContent = `NÍVEL: ${ident.total_niveis || "0"}`;
        const mcFoto = masterCard.querySelector(".mc-foto");
        if (mcFoto) {
          const expectedFotoHtml =
            agente.perfil && agente.perfil.foto_img
              ? `<img src="${agente.perfil.foto_img}" alt="Foto de ${ident.nome || "Agente"}">`
              : `<div style="color: #666; font-size: 11px; text-transform: uppercase; text-align: center; padding: 10px;">Sem Foto</div>`;
          if (mcFoto.innerHTML !== expectedFotoHtml) {
            mcFoto.innerHTML = expectedFotoHtml;
          }
        }
      } else {
        // Cria novo card caso ainda não exista
        const fotoHtml =
          agente.perfil && agente.perfil.foto_img
            ? `<img src="${agente.perfil.foto_img}" alt="Foto de ${ident.nome || 'Agente'}">`
            : `<div style="color: #666; font-size: 11px; text-transform: uppercase; text-align: center; padding: 10px;">Sem Foto</div>`;

        masterCard = document.createElement("div");
        masterCard.className = "master-card";
        masterCard.id = `master-card-${agenteDocId}`;

        masterCard.innerHTML = `
            <div class="mc-header">
              <div class="mc-foto">${fotoHtml}</div>
              <div class="mc-info">
                <h4 class="mc-name">${ident.nome || "Desconhecido"}</h4>
                <p class="mc-role">${ident.ocupacao || "Sem Ocupação"}</p>
                <p class="mc-level">NÍVEL: ${ident.total_niveis || "0"}</p>
              </div>
            </div>
            <div class="mc-attributes">
              <div><span>AGI</span><strong class="mc-attr-agi">${attr.agilidade || 0}</strong></div>
              <div><span>FOR</span><strong class="mc-attr-for">${attr.forca || 0}</strong></div>
              <div><span>INT</span><strong class="mc-attr-int">${attr.inteligencia || 0}</strong></div>
              <div><span>VIG</span><strong class="mc-attr-vig">${attr.vigor || 0}</strong></div>
              <div><span>COR</span><strong class="mc-attr-cor">${attr.corpo || 0}</strong></div>
              <div><span>CAR</span><strong class="mc-attr-car">${attr.carisma || 0}</strong></div>
              <div><span>SAB</span><strong class="mc-attr-sab">${attr.sabedoria || 0}</strong></div>
            </div>
            <div class="mc-status-bars">
              <div class="mc-bar-container">
                <div class="mc-bar-label">VIDA</div>
                <div class="mc-bar-bg">
                  <div class="mc-bar-fill pv-fill ${isPvOver ? "pv-overheal" : ""}" style="width: ${pvPerc}%"></div>
                  <div class="mc-bar-text mc-bar-text-pv">${pvCurrent} / ${st.pv_max || 0}${pvOverText}</div>
                </div>
                <div class="mc-bar-controls">
                  <button type="button" class="mc-ctrl-btn pv-sub-big" title="Tirar 5 PV" onclick="alterarStatusAgenteMestre('${agenteDocId}', 'pv', -5)">-5</button>
                  <button type="button" class="mc-ctrl-btn pv-sub" title="Tirar 1 PV" onclick="alterarStatusAgenteMestre('${agenteDocId}', 'pv', -1)">-1</button>
                  <input type="number" class="mc-ctrl-input" id="mc-input-pv-${agenteDocId}" value="${pvCurrent}" min="0" onchange="definirStatusAgenteMestre('${agenteDocId}', 'pv', this.value)" onkeydown="if(event.key==='Enter') this.blur()" />
                  <button type="button" class="mc-ctrl-btn pv-add" title="Adicionar 1 PV" onclick="alterarStatusAgenteMestre('${agenteDocId}', 'pv', 1)">+1</button>
                  <button type="button" class="mc-ctrl-btn pv-add-big" title="Adicionar 5 PV" onclick="alterarStatusAgenteMestre('${agenteDocId}', 'pv', 5)">+5</button>
                </div>
              </div>
              <div class="mc-bar-container">
                <div class="mc-bar-label">DETERMINAÇÃO</div>
                <div class="mc-bar-bg">
                  <div class="mc-bar-fill pd-fill ${isPdOver ? "pd-overheal" : ""}" style="width: ${pdPerc}%"></div>
                  <div class="mc-bar-text mc-bar-text-pd">${pdCurrent} / ${st.pd_max || 0}${pdOverText}</div>
                </div>
                <div class="mc-bar-controls">
                  <button type="button" class="mc-ctrl-btn pd-sub-big" title="Tirar 5 PD" onclick="alterarStatusAgenteMestre('${agenteDocId}', 'pd', -5)">-5</button>
                  <button type="button" class="mc-ctrl-btn pd-sub" title="Tirar 1 PD" onclick="alterarStatusAgenteMestre('${agenteDocId}', 'pd', -1)">-1</button>
                  <input type="number" class="mc-ctrl-input" id="mc-input-pd-${agenteDocId}" value="${pdCurrent}" min="0" onchange="definirStatusAgenteMestre('${agenteDocId}', 'pd', this.value)" onkeydown="if(event.key==='Enter') this.blur()" />
                  <button type="button" class="mc-ctrl-btn pd-add" title="Adicionar 1 PD" onclick="alterarStatusAgenteMestre('${agenteDocId}', 'pd', 1)">+1</button>
                  <button type="button" class="mc-ctrl-btn pd-add-big" title="Adicionar 5 PD" onclick="alterarStatusAgenteMestre('${agenteDocId}', 'pd', 5)">+5</button>
                </div>
              </div>
            </div>
            <div class="mc-combat">
              <div><span>DEFESA</span><strong class="mc-val-defesa" title="Clique para editar Defesa" style="cursor: pointer;" onclick="window.editarCombateAgenteMestre('${agenteDocId}', 'defesa')">${comb.defesa !== undefined && comb.defesa !== "" ? comb.defesa : 0}</strong></div>
              <div><span>RD</span><strong class="mc-val-rd" title="Clique para editar RD" style="cursor: pointer;" onclick="window.editarCombateAgenteMestre('${agenteDocId}', 'rd')">${comb.rd !== undefined && comb.rd !== "" ? comb.rd : 0}</strong></div>
              <div><span>DB</span><strong class="mc-val-db" title="Clique para editar DB" style="cursor: pointer;" onclick="window.editarCombateAgenteMestre('${agenteDocId}', 'db')">${comb.db !== undefined && comb.db !== "" ? comb.db : 0}</strong></div>
            </div>
            <div class="mc-footer">
              <button class="mc-btn-ficha" onclick="abrirFicha('${agenteDocId}', true)">Abrir Ficha do Agente</button>
            </div>
        `;
        escudoMestreContent.appendChild(masterCard);
      }
    });
  }
}

// Funções para alteração em tempo real pelo Mestre
window.alterarStatusAgenteMestre = async (agenteDocId, statKey, delta) => {
  const agente = cacheAgentesCampanha.get(agenteDocId);
  if (!agente) return;
  if (!agente.status) agente.status = {};
  const currentVal = Number(agente.status[statKey]) || 0;
  let novoVal = currentVal + delta;
  if (novoVal < 0) novoVal = 0;

  // Atualização imediata no cache local para resposta fluida sem congelamentos
  agente.status[statKey] = novoVal;
  renderizarUiAgentes();

  try {
    const agenteRef = doc(db, "agentes", String(agenteDocId));
    await updateDoc(agenteRef, {
      [`status.${statKey}`]: novoVal,
    });
  } catch (error) {
    console.error(`Erro ao atualizar ${statKey} do agente:`, error);
    alert(`Erro ao atualizar ${statKey.toUpperCase()}. Verifique as permissões.`);
  }
};

window.definirStatusAgenteMestre = async (agenteDocId, statKey, valorStr) => {
  const agente = cacheAgentesCampanha.get(agenteDocId);
  if (!agente) return;
  const num = parseInt(valorStr, 10);
  if (isNaN(num)) return;
  let novoVal = num;
  if (novoVal < 0) novoVal = 0;

  // Atualização imediata no cache local para resposta fluida sem congelamentos
  if (!agente.status) agente.status = {};
  agente.status[statKey] = novoVal;
  renderizarUiAgentes();

  try {
    const agenteRef = doc(db, "agentes", String(agenteDocId));
    await updateDoc(agenteRef, {
      [`status.${statKey}`]: novoVal,
    });
  } catch (error) {
    console.error(`Erro ao definir ${statKey} do agente:`, error);
    alert(`Erro ao definir ${statKey.toUpperCase()}. Verifique as permissões.`);
  }
};

window.editarCombateAgenteMestre = async (agenteDocId, statKey) => {
  const agente = cacheAgentesCampanha.get(agenteDocId);
  if (!agente) return;
  const label = statKey.toUpperCase();
  const valorAtual = agente.combate && agente.combate[statKey] !== undefined ? agente.combate[statKey] : "";
  const novoValor = prompt(`Alterar ${label} de ${agente.identidade?.nome || "Agente"}:`, valorAtual);
  if (novoValor === null) return; // Mestre cancelou o prompt

  if (!agente.combate) agente.combate = {};
  agente.combate[statKey] = novoValor;
  renderizarUiAgentes();

  try {
    const agenteRef = doc(db, "agentes", String(agenteDocId));
    await updateDoc(agenteRef, {
      [`combate.${statKey}`]: novoValor,
    });
  } catch (error) {
    console.error(`Erro ao atualizar combate.${statKey}:`, error);
    alert(`Erro ao atualizar ${label}. Verifique as permissões.`);
  }
};

window.renderizarListaAgentes = () => {
  iniciarOuvinteAgentes();
};



if (listaDiv && btnNovo) {
  btnNovo.addEventListener("click", async () => {
    const nome = inputNovoNome.value.trim();
    if (!nome) return alert("Por favor, digite um nome para o agente.");

    const novoAgente = criarAgenteEmBranco(nome);
    await salvarAgenteNuvem(novoAgente);
    abrirFicha(novoAgente.id);
  });

  window.abrirFicha = (id, canEdit = true) =>
    window.location.assign(`./ficha.html?id=${id}&readonly=${!canEdit}`);

  window.deletarPersonagem = async (id) => {
    if (
      confirm(
        "Excluir permanentemente este agente? As regras não permitem recuperação.",
      )
    ) {
      await deleteDoc(doc(db, "agentes", String(id)));
      renderizarListaAgentes();
    }
  };
}

// ==========================================
// MÓDULO 3: PÁGINA DA FICHA (EDIÇÃO)
// ==========================================
const formFicha = document.getElementById("form-ficha");

if (formFicha) {
  const urlParams = new URLSearchParams(window.location.search);
  const rawId = urlParams.get("id");
  const agenteId = rawId && rawId !== "0" && rawId !== "null" ? rawId : null;
  const isReadOnly = urlParams.get("readonly") === "true";
  let agenteAtual = criarAgenteEmBranco("Agente");
  let pendingUpdates = {};
  let saveTimeoutFicha;

  const MELHORIAS_ARMAS = [
    { nome: "Mira Laser", peso: 0.5, desc: "+1 nos testes de ataque" },
    { nome: "Silenciador", peso: 0.5, desc: "Ataques furtivos" },
    { nome: "Mira Telescópica", peso: 1.0, desc: "Alcance dobrado" },
    { nome: "Cano Longo", peso: 1.0, desc: "+1d6 dano" }
  ];

  function calcularModificadorDeslocamento(traumas) {
    let mod = 0;
    if (!Array.isArray(traumas)) return mod;
    traumas.forEach(t => {
      if (t.tipo === 'ferimento') {
        const nome = t.nome.toLowerCase();
        if (nome.includes('perna')) {
          mod -= 3.0;
        } else if (nome.includes('rótula') || nome.includes('joelho')) {
          mod -= 2.0;
        } else if (nome.includes('pé') || nome.includes('tornozelo') || nome.includes('pe ')) {
          mod -= 1.5;
        }
      }
    });
    return mod;
  }

  // Escala oficial de categorias de DB (Regras pág. 32 e 38)
  const CATEGORIAS_DB = ["-2", "-1", "0", "+1d4", "+1d6", "+2d6", "+3d6", "+4d6", "+5d6"];

  function calcularDbAumentado(dbAtual, passos = 1) {
    const idx = CATEGORIAS_DB.indexOf(String(dbAtual || "0"));
    const baseIdx = idx >= 0 ? idx : 2;
    return CATEGORIAS_DB[Math.min(CATEGORIAS_DB.length - 1, baseIdx + passos)];
  }

  function armaTemModificacaoPesada(arma) {
    return Array.isArray(arma?.melhorias) &&
      arma.melhorias.some(m => String(m || "").toLowerCase().trim() === "pesada");
  }

  function agenteTemRunaDaPele() {
    const eqs = Array.isArray(agenteAtual?.inventario?.equipamentos) ? agenteAtual.inventario.equipamentos : [];
    const habs = Array.isArray(agenteAtual?.habilidades?.lista) ? agenteAtual.habilidades.lista : [];
    const matchRuna = (obj) => {
      const texto = `${obj?.id || ""} ${obj?.nome || ""} ${obj?.desc || ""} ${obj?.descricao || ""}`.toLowerCase();
      return texto.includes("runa_da_pele") || texto.includes("runa da pele");
    };
    return eqs.some(matchRuna) || habs.some(matchRuna);
  }

  function agenteTemExoesqueletoMilitar() {
    const eqs = Array.isArray(agenteAtual?.inventario?.equipamentos) ? agenteAtual.inventario.equipamentos : [];
    return eqs.some(eq => {
      const texto = `${eq?.id || ""} ${eq?.nome || ""}`.toLowerCase();
      return texto.includes("exoesqueleto_militar") || texto.includes("exoesqueleto militar");
    });
  }

  function isPoderMinorDivinity(item) {
    const texto = `${item?.id || ""} ${item?.nome || ""}`.toLowerCase();
    return texto.includes("minor_divinity") || texto.includes("minor divinity");
  }

  function calcularEAtualizarCargaESpeed(salvarNuvem = false) {
    if (!agenteAtual) return;
    
    // Capacidade de Carga: calculada a partir de Força (Regras Oficiais pág. 80)
    const forVal = parseInt(agenteAtual.atributos?.forca) || 0;
    let valorBaseCarga = forVal;

    // Habilidade "Inventário Otimizado" (pág. 49): usa Intelecto no lugar da Força para calcular capacidade de carga
    const temInventarioOtimizado = Array.isArray(agenteAtual.habilidades?.lista) &&
      agenteAtual.habilidades.lista.some(h => {
        const n = (h.id || h.nome || "").toLowerCase();
        return n.includes("inventario_otimizado") || n.includes("inventário otimizado");
      });
    if (temInventarioOtimizado) {
      valorBaseCarga = parseInt(agenteAtual.atributos?.inteligencia) || 0;
    }

    // Habilidade "Mochileiro" (pág. 46): seu limite de carga aumenta em 5 quilos
    const temMochileiro = Array.isArray(agenteAtual.habilidades?.lista) &&
      agenteAtual.habilidades.lista.some(h => {
        const n = (h.id || h.nome || "").toLowerCase();
        return n.includes("mochileiro");
      });
    const bonusCarga = temMochileiro ? 5 : 0;

    const cargaLeve = (valorBaseCarga / 4);
    const cargaMod = (valorBaseCarga / 2);
    const cargaMax = valorBaseCarga + bonusCarga;

    const cargaLeveEl = document.getElementById("recursos-carga_leve");
    const cargaModEl = document.getElementById("recursos-carga_moderada");
    const cargaMaxEl = document.getElementById("recursos-carga_maxima");
    const strLeve = `${cargaLeve.toFixed(1)} kg`;
    const strMod = `${cargaMod.toFixed(1)} kg`;
    const strMax = `${cargaMax.toFixed(1)} kg`;

    if (cargaLeveEl) cargaLeveEl.value = strLeve;
    if (cargaModEl) cargaModEl.value = strMod;
    if (cargaMaxEl) cargaMaxEl.value = strMax;

    if (!agenteAtual.recursos) agenteAtual.recursos = {};
    agenteAtual.recursos.carga_leve = strLeve;
    agenteAtual.recursos.carga_moderada = strMod;
    agenteAtual.recursos.carga_maxima = strMax;

    let pesoTotal = 0;

    // 1. Armas, Modificações e Balas (0.01 kg por munição segundo regras oficiais pág. 74)
    const armas = Array.isArray(agenteAtual.inventario?.armas) ? agenteAtual.inventario.armas : [];
    armas.forEach(arma => {
      const q = parseInt(arma.qtd) || 1;
      const basePeso = parseFloat(arma.peso) || 0;
      const temPesada = armaTemModificacaoPesada(arma);
      const pesoBaseEfetivo = temPesada ? (basePeso * 2) : basePeso;
      let extraPeso = 0;
      if (Array.isArray(arma.melhorias)) {
        arma.melhorias.forEach(melNome => {
          const modObj = REGRAS.modificacoesArmas?.find(m => m.nome === melNome);
          if (modObj && typeof modObj.peso === "number") extraPeso += modObj.peso;
        });
      }

      let pesoBalas = 0;
      const munMax = parseInt(arma.munMax) || 0;
      if (munMax > 0) {
        const curMun = arma.mun !== undefined ? parseInt(arma.mun) || 0 : munMax;
        const pentes = arma.pentes !== undefined ? parseInt(arma.pentes) || 0 : 1;
        const totalBalas = curMun + (pentes * munMax);
        pesoBalas = totalBalas * 0.01;
      }

      pesoTotal += (pesoBaseEfetivo + extraPeso + pesoBalas) * q;
    });

    // 2. Equipamentos Gerais
    const eqs = Array.isArray(agenteAtual.inventario?.equipamentos) ? agenteAtual.inventario.equipamentos : [];
    eqs.forEach(eq => {
      const q = parseInt(eq.qtd) || 1;
      const basePeso = parseFloat(eq.peso) || 0;
      pesoTotal += basePeso * q;
    });

    const strPeso = `${pesoTotal.toFixed(2)} kg`;
    const pesoTotalEl = document.getElementById("inventario-peso");
    if (pesoTotalEl) {
      pesoTotalEl.value = strPeso;
    }
    if (!agenteAtual.inventario) agenteAtual.inventario = {};
    agenteAtual.inventario.peso = strPeso;

    if (salvarNuvem) {
      atualizarCampoDebounced("recursos", "carga_leve", strLeve);
      atualizarCampoDebounced("recursos", "carga_moderada", strMod);
      atualizarCampoDebounced("recursos", "carga_maxima", strMax);
      atualizarCampoDebounced("inventario", "peso", strPeso);
    }

    // 3. Indicador Visual de Penalidade de Carga e Deslocamento
    const badgeEl = document.getElementById("carga-status-badge");
    const penalidadeTextEl = document.getElementById("carga-penalidade-text");
    const deslocamentoTextEl = document.getElementById("carga-deslocamento-text");

    if (badgeEl && penalidadeTextEl && deslocamentoTextEl) {
      let baseSpeed = 6.0;
      const detalhesSpeed = ["Base: 6.0m"];

      // Habilidade "Atlético" (Regras Oficiais pág. 44): Recebe +3m em seu deslocamento
      const temAtletico = Array.isArray(agenteAtual.habilidades?.lista) &&
        agenteAtual.habilidades.lista.some(h => {
          const n = (h.id || h.nome || "").toLowerCase();
          return n.includes("atletico") || n.includes("atlético");
        });
      if (temAtletico) {
        baseSpeed += 3.0;
        detalhesSpeed.push("Atlético: +3.0m");
      }

      // Runa da Pele (Bandas Além do Véu pág. 46): +1.5m em deslocamento
      const temRunaPele = agenteTemRunaDaPele();
      if (temRunaPele) {
        baseSpeed += 1.5;
        detalhesSpeed.push("Runa da Pele: +1.5m");
      }

      const modFerimentos = calcularModificadorDeslocamento(agenteAtual.perfil?.traumas);
      if (modFerimentos !== 0) {
        detalhesSpeed.push(`Ferimentos: ${modFerimentos > 0 ? "+" : ""}${modFerimentos.toFixed(1)}m`);
      }
      let speedCalculado = Math.max(0, baseSpeed + modFerimentos);
      const temExoesqueleto = agenteTemExoesqueletoMilitar();

      badgeEl.className = "carga-badge";

      if (valorBaseCarga === 0 && pesoTotal === 0) {
        badgeEl.classList.add("carga-leve");
        badgeEl.textContent = "CARGA LEVE";
        penalidadeTextEl.textContent = "Sem penalidades.";
        deslocamentoTextEl.textContent = `Deslocamento: ${speedCalculado.toFixed(1)}m`;
      } else if (pesoTotal <= cargaLeve) {
        badgeEl.classList.add("carga-leve");
        badgeEl.textContent = "CARGA LEVE";
        penalidadeTextEl.textContent = "Sem penalidades.";
        deslocamentoTextEl.textContent = `Deslocamento: ${speedCalculado.toFixed(1)}m`;
      } else if (pesoTotal <= cargaMod) {
        badgeEl.classList.add("carga-moderada");
        badgeEl.textContent = "CARGA MODERADA";
        penalidadeTextEl.textContent = "Deslocamento reduzido pela metade.";
        speedCalculado = speedCalculado / 2;
        detalhesSpeed.push("Carga Moderada: ÷2");
        deslocamentoTextEl.textContent = `Deslocamento: ${speedCalculado.toFixed(1)}m`;
      } else if (pesoTotal <= cargaMax) {
        badgeEl.classList.add("carga-maxima");
        badgeEl.textContent = "CARGA MÁXIMA";
        penalidadeTextEl.textContent = temExoesqueleto
          ? "Metade do movimento (Exoesqueleto Militar ignora +2 em testes Físicos)."
          : "+2 de penalidade em testes Físicos e metade do movimento.";
        speedCalculado = speedCalculado / 2;
        detalhesSpeed.push("Carga Máxima: ÷2");
        deslocamentoTextEl.textContent = `Deslocamento: ${speedCalculado.toFixed(1)}m`;
      } else {
        badgeEl.classList.add("carga-sobrecarga");
        badgeEl.textContent = "SOBRECARGA";
        penalidadeTextEl.textContent = "Limite excedido! Personagem incapaz de se mover (0m).";
        detalhesSpeed.push("Sobrecarga: 0m");
        deslocamentoTextEl.textContent = "Deslocamento: 0.0m";
      }
      deslocamentoTextEl.title = `Deslocamento (${detalhesSpeed.join(" | ")})`;
    }
  }

  function calcularBonusHabilidadesStatus() {
    const lista = Array.isArray(agenteAtual?.habilidades?.lista) ? agenteAtual.habilidades.lista : [];
    
    const vig = parseInt(agenteAtual?.atributos?.vigor) || 0;
    const cor = parseInt(agenteAtual?.atributos?.corpo) || 0;
    const int = parseInt(agenteAtual?.atributos?.inteligencia) || 0;
    const sab = parseInt(agenteAtual?.atributos?.sabedoria) || 0;

    let bonusPvVigor = 0;
    let bonusPvCorpo = 0;
    let detalhePvVigor = "";
    let detalhePvCorpo = "";

    let bonusPdInt = 0;
    let bonusPdSab = 0;
    let detalhePdInt = "";
    let detalhePdSab = "";

    let temTatuagemArrepiante = false;

    const vitalidades = [];
    const dedicacoes = [];

    lista.forEach((h, idx) => {
      const id = String(h.id || "").toLowerCase();
      const nome = String(h.nome || "").toLowerCase();
      const desc = String(h.descricao || "").toLowerCase();
      const alvo = String(h.atributoAlvo || "").toLowerCase();

      // Checagem Tatuagem Arrepiante (Bandas Além do Véu pág. 9)
      if (id.includes("tatuagem_arrepiante") || nome.includes("tatuagem arrepiante") || desc.includes("tatuagem arrepiante")) {
        temTatuagemArrepiante = true;
      }

      // Checagem Vitalidade (Livro de Regras pág. 47)
      if (id.includes("vitalidade") || nome.includes("vitalidade")) {
        let tier = 1; // Melhorada (/20)
        let tierNome = "Melhorada";
        if (id.includes("soberana") || nome.includes("soberana")) {
          tier = 3; // Soberana (/10)
          tierNome = "Soberana";
        } else if (id.includes("reforcada") || nome.includes("reforcada") || nome.includes("reforçada")) {
          tier = 2; // Reforçada (/15)
          tierNome = "Reforçada";
        }

        let attr = alvo;
        if (!attr) {
          if (nome.includes("vigor") || desc.includes("vigor")) attr = "vigor";
          else if (nome.includes("corpo") || desc.includes("corpo")) attr = "corpo";
        }
        vitalidades.push({ idx, item: h, tier, tierNome, attr });
      }

      // Checagem Dedicação (Livro de Regras pág. 48)
      if (id.includes("dedicacao") || id.includes("dedicação") || nome.includes("dedicacao") || nome.includes("dedicação")) {
        let tier = 1; // Dedicação (/20)
        let tierNome = "Dedicação";
        if (id.includes("soberana") || nome.includes("soberana")) {
          tier = 3; // Soberana (/10)
          tierNome = "Soberana";
        } else if (id.includes("insistente") || nome.includes("insistente")) {
          tier = 2; // Insistente (/15)
          tierNome = "Insistente";
        }

        let attr = alvo;
        if (!attr) {
          if (nome.includes("intelecto") || nome.includes("inteligência") || nome.includes("inteligencia") || desc.includes("intelecto")) attr = "inteligencia";
          else if (nome.includes("sabedoria") || desc.includes("sabedoria")) attr = "sabedoria";
        }
        dedicacoes.push({ idx, item: h, tier, tierNome, attr });
      }
    });

    // Vitalidade: Alocação e cálculo por atributo
    let maxTierVigor = 0;
    let maxTierCorpo = 0;
    let nomeTierVig = "";
    let nomeTierCor = "";

    // 1º passo: Atributos explícitos
    vitalidades.forEach(v => {
      if (v.attr === "vigor") {
        if (v.tier > maxTierVigor) { maxTierVigor = v.tier; nomeTierVig = v.tierNome; }
      } else if (v.attr === "corpo") {
        if (v.tier > maxTierCorpo) { maxTierCorpo = v.tier; nomeTierCor = v.tierNome; }
      }
    });

    // 2º passo: Atributos implícitos (alocação inteligente para melhor benefício)
    vitalidades.filter(v => !v.attr || (v.attr !== "vigor" && v.attr !== "corpo")).forEach(v => {
      if (!maxTierVigor && !maxTierCorpo) {
        if (vig >= cor) { maxTierVigor = v.tier; nomeTierVig = v.tierNome; }
        else { maxTierCorpo = v.tier; nomeTierCor = v.tierNome; }
      } else if (!maxTierVigor) {
        maxTierVigor = v.tier; nomeTierVig = v.tierNome;
      } else if (!maxTierCorpo) {
        maxTierCorpo = v.tier; nomeTierCor = v.tierNome;
      } else {
        if (v.tier > maxTierVigor && vig >= cor) { maxTierVigor = v.tier; nomeTierVig = v.tierNome; }
        else if (v.tier > maxTierCorpo) { maxTierCorpo = v.tier; nomeTierCor = v.tierNome; }
      }
    });

    const divisorVig = maxTierVigor === 3 ? 10 : (maxTierVigor === 2 ? 15 : (maxTierVigor === 1 ? 20 : 0));
    if (divisorVig > 0 && vig > 0) {
      bonusPvVigor = Math.floor(vig / divisorVig);
      detalhePvVigor = `Vitalidade ${nomeTierVig} (Vigor): +${bonusPvVigor}`;
    }

    const divisorCor = maxTierCorpo === 3 ? 10 : (maxTierCorpo === 2 ? 15 : (maxTierCorpo === 1 ? 20 : 0));
    if (divisorCor > 0 && cor > 0) {
      bonusPvCorpo = Math.floor(cor / divisorCor);
      detalhePvCorpo = `Vitalidade ${nomeTierCor} (Corpo): +${bonusPvCorpo}`;
    }

    // Dedicação: Alocação e cálculo por atributo
    let maxTierInt = 0;
    let maxTierSab = 0;
    let nomeTierInt = "";
    let nomeTierSab = "";

    // 1º passo: Atributos explícitos
    dedicacoes.forEach(d => {
      if (d.attr === "inteligencia" || d.attr === "intelecto") {
        if (d.tier > maxTierInt) { maxTierInt = d.tier; nomeTierInt = d.tierNome; }
      } else if (d.attr === "sabedoria") {
        if (d.tier > maxTierSab) { maxTierSab = d.tier; nomeTierSab = d.tierNome; }
      }
    });

    // 2º passo: Atributos implícitos
    dedicacoes.filter(d => !d.attr || (d.attr !== "inteligencia" && d.attr !== "intelecto" && d.attr !== "sabedoria")).forEach(d => {
      if (!maxTierInt && !maxTierSab) {
        if (sab >= int) { maxTierSab = d.tier; nomeTierSab = d.tierNome; }
        else { maxTierInt = d.tier; nomeTierInt = d.tierNome; }
      } else if (!maxTierSab) {
        maxTierSab = d.tier; nomeTierSab = d.tierNome;
      } else if (!maxTierInt) {
        maxTierInt = d.tier; nomeTierInt = d.tierNome;
      } else {
        if (d.tier > maxTierSab && sab >= int) { maxTierSab = d.tier; nomeTierSab = d.tierNome; }
        else if (d.tier > maxTierInt) { maxTierInt = d.tier; nomeTierInt = d.tierNome; }
      }
    });

    const divisorInt = maxTierInt === 3 ? 10 : (maxTierInt === 2 ? 15 : (maxTierInt === 1 ? 20 : 0));
    if (divisorInt > 0 && int > 0) {
      bonusPdInt = Math.floor(int / divisorInt);
      detalhePdInt = `Dedicação ${nomeTierInt} (Intelecto): +${bonusPdInt}`;
    }

    const divisorSab = maxTierSab === 3 ? 10 : (maxTierSab === 2 ? 15 : (maxTierSab === 1 ? 20 : 0));
    if (divisorSab > 0 && sab > 0) {
      bonusPdSab = Math.floor(sab / divisorSab);
      detalhePdSab = `Dedicação ${nomeTierSab} (Sabedoria): +${bonusPdSab}`;
    }

    return {
      bonusPvVigor,
      bonusPvCorpo,
      bonusPvTotal: bonusPvVigor + bonusPvCorpo,
      detalhePvVigor,
      detalhePvCorpo,
      bonusPdInt,
      bonusPdSab,
      bonusPdTotal: bonusPdInt + bonusPdSab,
      detalhePdInt,
      detalhePdSab,
      temTatuagemArrepiante
    };
  }

  function gerarDescricaoPvMax(pvTotal, baseAtributos, vig, cor, bonusHabs, mod) {
    const linhas = [
      `PV Máximo: ${pvTotal}`,
      "──────────────────────────────────────────",
      `• Base dos Atributos: ${baseAtributos}  ((Vigor: ${vig} + Corpo: ${cor}) ÷ 5)`
    ];
    if (bonusHabs.detalhePvVigor) linhas.push(`• ${bonusHabs.detalhePvVigor}`);
    if (bonusHabs.detalhePvCorpo) linhas.push(`• ${bonusHabs.detalhePvCorpo}`);
    if (mod !== 0) linhas.push(`• Modificador Manual: ${mod > 0 ? "+" : ""}${mod}`);
    linhas.push("──────────────────────────────────────────");
    linhas.push(`Total: ${pvTotal} PV (Editável manualmente)`);
    return linhas.join("\n");
  }

  function gerarDescricaoPdMax(pdTotal, baseAtributos, int, sab, bonusHabs, mod) {
    if (bonusHabs.temTatuagemArrepiante) {
      return [
        "PD Máximo: 1",
        "──────────────────────────────────────────",
        "• Tatuagem Arrepiante: PD Máximo travado permanentemente em 1.",
        "• Habilidades, poderes e rituais passam a custar 0 PD."
      ].join("\n");
    }
    const linhas = [
      `PD Máximo: ${pdTotal}`,
      "──────────────────────────────────────────",
      `• Base dos Atributos: ${baseAtributos}  ((Inteligência: ${int} + Sabedoria: ${sab}) ÷ 5)`
    ];
    if (bonusHabs.detalhePdInt) linhas.push(`• ${bonusHabs.detalhePdInt}`);
    if (bonusHabs.detalhePdSab) linhas.push(`• ${bonusHabs.detalhePdSab}`);
    if (mod !== 0) linhas.push(`• Modificador Manual: ${mod > 0 ? "+" : ""}${mod}`);
    linhas.push("──────────────────────────────────────────");
    linhas.push(`Total: ${pdTotal} PD (Editável manualmente)`);
    return linhas.join("\n");
  }

  function atualizarCalculosAutomaticos(salvarNuvem = true) {
    if (!agenteAtual) return;

    const deveSalvarNuvem = salvarNuvem || (
      agenteId && (
        agenteAtual.combate?.defesa === undefined ||
        agenteAtual.combate?.rd === undefined ||
        agenteAtual.combate?.db === undefined
      )
    );

    const bonusHabs = calcularBonusHabilidadesStatus();

    // 1. PV Máximo: (Vigor + Corpo) / 5 + Bônus de Habilidades (Regra Oficial pág. 31 e 47)
    const vig = parseInt(agenteAtual.atributos?.vigor) || 0;
    const cor = parseInt(agenteAtual.atributos?.corpo) || 0;
    const pvMaxBase = Math.floor((vig + cor) / 5);
    const pvMaxEl = document.getElementById("status-pv_max");

    if (!agenteAtual.status) agenteAtual.status = {};

    let pvMod = Number(agenteAtual.status.pv_max_mod) || 0;
    // Auto-cura do bug de delta residual
    if (pvMaxBase > 1 && pvMod === (1 - pvMaxBase)) {
      pvMod = 0;
      agenteAtual.status.pv_max_mod = 0;
    }

    const pvSalvo = Number(agenteAtual.status.pv_max) || 0;
    const pvTotalCalculado = pvMaxBase + bonusHabs.bonusPvTotal + pvMod;
    const pvTotal = (pvMaxBase > 0 || bonusHabs.bonusPvTotal > 0)
      ? Math.max(1, pvTotalCalculado)
      : (pvMod > 0 ? pvMod : (pvSalvo > 0 ? pvSalvo : 0));
    agenteAtual.status.pv_max = pvTotal;

    if (pvMaxEl) {
      const descPv = gerarDescricaoPvMax(pvTotal, pvMaxBase, vig, cor, bonusHabs, pvMod);
      pvMaxEl.title = descPv;
      const labelPv = pvMaxEl.closest("label");
      if (labelPv) labelPv.title = descPv;
      if (document.activeElement !== pvMaxEl) {
        pvMaxEl.value = pvTotal > 0 ? pvTotal : "";
      }
    }
    if (deveSalvarNuvem) {
      atualizarCampoDebounced("status", "pv_max", pvTotal);
      atualizarCampoDebounced("status", "pv_max_mod", pvMod);
    }

    // Se PV atual estiver vazio ou indefinido, inicializa com o PV Máximo
    const pvEl = document.getElementById("status-pv");
    if (pvEl && (agenteAtual.status.pv === undefined || agenteAtual.status.pv === null || agenteAtual.status.pv === "")) {
      pvEl.value = pvTotal > 0 ? pvTotal : "";
      agenteAtual.status.pv = pvTotal;
      if (deveSalvarNuvem && pvTotal > 0) atualizarCampoDebounced("status", "pv", pvTotal);
    }

    // 2. PD Máximo: (Inteligência + Sabedoria) / 5 + Bônus de Habilidades (ou 1 se Tatuagem Arrepiante)
    const int = parseInt(agenteAtual.atributos?.inteligencia) || 0;
    const sab = parseInt(agenteAtual.atributos?.sabedoria) || 0;
    const pdMaxBase = Math.floor((int + sab) / 5);
    const pdMaxEl = document.getElementById("status-pd_max");

    let pdMod = Number(agenteAtual.status.pd_max_mod) || 0;
    // Auto-cura do bug de delta residual
    if (pdMaxBase > 1 && pdMod === (1 - pdMaxBase)) {
      pdMod = 0;
      agenteAtual.status.pd_max_mod = 0;
    }

    const pdSalvo = Number(agenteAtual.status.pd_max) || 0;
    let pdTotal = 0;

    if (bonusHabs.temTatuagemArrepiante) {
      pdTotal = 1;
      agenteAtual.status.pd_max = 1;
      const descPd = gerarDescricaoPdMax(1, pdMaxBase, int, sab, bonusHabs, 0);
      if (pdMaxEl) {
        pdMaxEl.title = descPd;
        const labelPd = pdMaxEl.closest("label");
        if (labelPd) labelPd.title = descPd;
        if (document.activeElement !== pdMaxEl) {
          pdMaxEl.value = 1;
        }
      }
    } else {
      const pdTotalCalculado = pdMaxBase + bonusHabs.bonusPdTotal + pdMod;
      pdTotal = (pdMaxBase > 0 || bonusHabs.bonusPdTotal > 0)
        ? Math.max(1, pdTotalCalculado)
        : (pdMod > 0 ? pdMod : (pdSalvo > 0 ? pdSalvo : 0));
      agenteAtual.status.pd_max = pdTotal;

      if (pdMaxEl) {
        const descPd = gerarDescricaoPdMax(pdTotal, pdMaxBase, int, sab, bonusHabs, pdMod);
        pdMaxEl.title = descPd;
        const labelPd = pdMaxEl.closest("label");
        if (labelPd) labelPd.title = descPd;
        if (document.activeElement !== pdMaxEl) {
          pdMaxEl.value = pdTotal > 0 ? pdTotal : "";
        }
      }
    }

    if (deveSalvarNuvem) {
      atualizarCampoDebounced("status", "pd_max", pdTotal);
      atualizarCampoDebounced("status", "pd_max_mod", pdMod);
    }

    // Se PD atual estiver vazio ou indefinido, inicializa com o PD Máximo
    const pdEl = document.getElementById("status-pd");
    if (pdEl && (agenteAtual.status.pd === undefined || agenteAtual.status.pd === null || agenteAtual.status.pd === "")) {
      pdEl.value = pdTotal > 0 ? pdTotal : "";
      agenteAtual.status.pd = pdTotal;
      if (deveSalvarNuvem && pdTotal > 0) atualizarCampoDebounced("status", "pd", pdTotal);
    }

    // 3. Dano Bônus (DB): Força + Corpo (Regra Oficial pág. 32)
    const forca = parseInt(agenteAtual.atributos?.forca) || 0;
    const somaForCor = forca + cor;
    let baseIndex = 2; // Categoria base "0"
    if (somaForCor > 0) {
      if (somaForCor <= 59) baseIndex = 0; // -2
      else if (somaForCor <= 79) baseIndex = 1; // -1
      else if (somaForCor <= 119) baseIndex = 2; // 0
      else if (somaForCor <= 159) baseIndex = 3; // +1d4
      else if (somaForCor <= 209) baseIndex = 4; // +1d6
      else baseIndex = 5; // +2d6
    }

    // Habilidade "Golpe Pesado" (Regras pág. 38): Seu DB aumenta em uma categoria
    const countGolpePesado = Array.isArray(agenteAtual.habilidades?.lista)
      ? agenteAtual.habilidades.lista.filter(h => {
          const n = (h.id || h.nome || "").toLowerCase();
          return n.includes("golpe_pesado") || n.includes("golpe pesado");
        }).length
      : 0;

    const categoriaFinal = Math.min(CATEGORIAS_DB.length - 1, baseIndex + countGolpePesado);
    const dbCalculado = CATEGORIAS_DB[categoriaFinal];

    // Habilidade "Pugilista" (Regras pág. 46): Ataques desarmados causam 1d6 + DB (base é 1d3 + DB, pág. 32)
    const temPugilista = Array.isArray(agenteAtual.habilidades?.lista) &&
      agenteAtual.habilidades.lista.some(h => {
        const n = (h.id || h.nome || "").toLowerCase();
        return n.includes("pugilista");
      });
    const dadoDesarmadoBase = temPugilista ? "1d6" : "1d3";
    const danoDesarmadoTotal = dbCalculado === "0"
      ? dadoDesarmadoBase
      : `${dadoDesarmadoBase} ${dbCalculado.startsWith("-") ? dbCalculado : "+" + dbCalculado}`;

    const dbEl = document.getElementById("combate-db");
    if (dbEl && dbEl.value !== dbCalculado) {
      dbEl.value = dbCalculado;
    }
    if (dbEl) {
      let infoExtra = `Dano Bônus: ${dbCalculado} (Base Força+Corpo: ${somaForCor}`;
      if (countGolpePesado > 0) infoExtra += ` | +${countGolpePesado} cat. por Golpe Pesado`;
      infoExtra += `) | Ataque Desarmado: ${danoDesarmadoTotal}${temPugilista ? " (Pugilista)" : ""}`;
      dbEl.title = infoExtra;
    }
    if (!agenteAtual.combate) agenteAtual.combate = { rd: 0, defesa: 0, db: "0" };
    agenteAtual.combate.db = dbCalculado;
    if (deveSalvarNuvem) {
      atualizarCampoDebounced("combate", "db", dbCalculado);
    }

    // 4. Defesa Passiva: Agilidade / 20 + Bônus de Equipamento (Regra Oficial pág. 32)
    const agi = parseInt(agenteAtual.atributos?.agilidade) || 0;
    const bonusAgi = Math.floor(agi / 20);
    let bonusEquip = 0;
    const eqs = Array.isArray(agenteAtual.inventario?.equipamentos) ? agenteAtual.inventario.equipamentos : [];
    eqs.forEach(eq => {
      if (eq.defesa) bonusEquip += parseInt(eq.defesa) || 0;
    });

    // Poder "Precognição" (Regras pág. 63): +2 em Defesa e em testes de resistência
    const temPrecognicao = Array.isArray(agenteAtual.habilidades?.lista) &&
      agenteAtual.habilidades.lista.some(h => {
        const n = (h.id || h.nome || "").toLowerCase();
        return n.includes("precognicao") || n.includes("precognição");
      });
    const bonusPrecognicao = temPrecognicao ? 2 : 0;

    const defesaCalculada = bonusAgi + bonusEquip + bonusPrecognicao;
    const defesaEl = document.getElementById("combate-defesa");
    if (defesaEl && String(defesaEl.value) !== String(defesaCalculada)) {
      defesaEl.value = defesaCalculada;
    }
    if (defesaEl) {
      let infoDef = `Defesa Passiva: ${defesaCalculada} (Agilidade/20: ${bonusAgi}`;
      if (bonusEquip > 0) infoDef += ` + Equipamentos: ${bonusEquip}`;
      if (bonusPrecognicao > 0) infoDef += ` + Precognição: +2`;
      infoDef += `)`;
      defesaEl.title = infoDef;
    }
    agenteAtual.combate.defesa = defesaCalculada;
    if (deveSalvarNuvem) {
      atualizarCampoDebounced("combate", "defesa", defesaCalculada);
    }

    // 5. Redução de Dano (RD): Soma de RD das vestimentas e proteções do inventário
    let rdEquipamentos = 0;
    let temProtecaoPesada = false;
    eqs.forEach(eq => {
      if (eq.rd != null && eq.rd !== "") {
        const val = Number(eq.rd) || 0;
        rdEquipamentos += val;
        // Pág. 86: Uma vestimenta é considerada Proteção Pesada se der 4 ou + de RD
        if (val >= 4) temProtecaoPesada = true;
      }
    });

    // Habilidade "Tanque de Guerra" (pág. 46): se tiver Encouraçado e proteção pesada (RD >= 4), RD aumenta em +2
    const temTanqueDeGuerra = Array.isArray(agenteAtual.habilidades?.lista) &&
      agenteAtual.habilidades.lista.some(h => {
        const n = (h.id || h.nome || "").toLowerCase();
        return n.includes("tanque_de_guerra") || n.includes("tanque de guerra");
      });
    const bonusTanque = (temTanqueDeGuerra && temProtecaoPesada) ? 2 : 0;

    // Runa da Pele (Bandas Além do Véu pág. 46): +2 RD
    const bonusRunaPeleRd = agenteTemRunaDaPele() ? 2 : 0;

    // Habilidade "Teorista das Conspirações" (pág. 51): +1 RD contra dano mental
    const temTeorista = Array.isArray(agenteAtual.habilidades?.lista) &&
      agenteAtual.habilidades.lista.some(h => {
        const n = (h.id || h.nome || "").toLowerCase();
        return n.includes("teorista_das_conspiracoes") || n.includes("teorista das conspirações") || n.includes("teorista das conspiracoes");
      });

    const rdCalculado = rdEquipamentos + bonusTanque + bonusRunaPeleRd;

    const rdEl = document.getElementById("combate-rd");
    if (rdEl && String(rdEl.value) !== String(rdCalculado)) {
      rdEl.value = rdCalculado;
    }
    if (rdEl) {
      const linhasRd = [`Redução de Dano (RD): ${rdCalculado}`];
      const detalhesRd = [];
      if (rdEquipamentos > 0) detalhesRd.push(`• Equipamentos/Proteções: ${rdEquipamentos}`);
      if (bonusTanque > 0) detalhesRd.push(`• Tanque de Guerra (Proteção Pesada): +${bonusTanque}`);
      if (bonusRunaPeleRd > 0) detalhesRd.push(`• Runa da Pele: +${bonusRunaPeleRd}`);
      if (temTeorista) detalhesRd.push(`• Teorista das Conspirações: +1 RD contra dano mental`);
      if (detalhesRd.length > 0) {
        linhasRd.push("──────────────────────────────────────────", ...detalhesRd);
      }
      rdEl.title = linhasRd.join("\n");
    }
    agenteAtual.combate.rd = rdCalculado;
    if (deveSalvarNuvem) {
      atualizarCampoDebounced("combate", "rd", rdCalculado);
    }

    // Atualizar cards de armas caso alguma tenha modificação "Pesada" (que depende do DB atual)
    if (Array.isArray(agenteAtual.inventario?.armas) && agenteAtual.inventario.armas.some(armaTemModificacaoPesada)) {
      renderizarArmas();
    }

    // 6. Limites de Carga e Penalidades de Deslocamento
    calcularEAtualizarCargaESpeed(deveSalvarNuvem);
  }

  function renderizarTraumas() {
    const container = document.getElementById("traumas-clinicos-container");
    if (!container) return;
    container.innerHTML = "";
    
    const traumas = Array.isArray(agenteAtual?.perfil?.traumas) ? agenteAtual.perfil.traumas : [];
    if (traumas.length === 0) {
      container.innerHTML = '<p style="color: var(--muted); font-style: italic; font-size: 11px; margin: 0;">Nenhum trauma clínico registrado.</p>';
      return;
    }

    traumas.forEach((t, index) => {
      const card = document.createElement("div");
      card.className = "interactive-item-card";
      
      let badge = "Trauma";
      if (t.tipo === "ferimento") badge = "Ferimento Grave";
      else if (t.tipo === "mania") badge = "Mania";
      else if (t.tipo === "fobia") badge = "Fobia";
      else if (t.tipo === "maldicao") badge = "Maldição do Véu";
      else badge = "Fobia/Mania";
      const desc = t.efeito || t.descricao || "";

      card.innerHTML = `
        <div class="item-card-header">
          <span class="item-card-title">${t.nome}</span>
          ${isReadOnly ? "" : `
            <div class="item-card-actions">
              <button type="button" class="item-card-edit" onclick="window.editarTrauma(${index})">Editar</button>
              <button type="button" class="item-card-remove" onclick="window.removerTrauma(${index})">Remover</button>
            </div>
          `}
        </div>
        <div class="item-card-details">${badge}</div>
        ${desc ? `<div class="item-card-desc">${desc}</div>` : ""}
      `;
      container.appendChild(card);
    });
  }

  function renderizarArmas() {
    const container = document.getElementById("inventario-armas-lista");
    if (!container) return;
    container.innerHTML = "";

    const armas = Array.isArray(agenteAtual?.inventario?.armas) ? agenteAtual.inventario.armas : [];
    if (armas.length === 0) {
      container.innerHTML = '<p style="color: var(--muted); font-style: italic; font-size: 11px; margin: 0;">Nenhuma arma no inventário.</p>';
      return;
    }

    armas.forEach((arma, index) => {
      const card = document.createElement("div");
      card.className = "interactive-item-card";

      const temPesada = armaTemModificacaoPesada(arma);
      const basePesoArma = parseFloat(arma.peso) || 0;
      const pesoExibido = temPesada ? Number((basePesoArma * 2).toFixed(2)) : basePesoArma;

      let detailsStr = `<strong>${escapeHtml(arma.tipo || arma.categoria || "Arma")}</strong>`;
      if (arma.dano && arma.dano !== "-") {
        const danoBaseStr = String(arma.dano).trim();
        let danoHtml = `<strong>${escapeHtml(danoBaseStr)}</strong>`;
        if (temPesada && !/^stun$/i.test(danoBaseStr)) {
          const dbAtual = agenteAtual?.combate?.db || "0";
          if (/\bdb\b/i.test(danoBaseStr)) {
            const dbPesada = calcularDbAumentado(dbAtual, 1);
            danoHtml += ` <span style="font-size: 11px; color: var(--muted);" title="Modificação Pesada: DB sobe +1 categoria (${dbAtual} → ${dbPesada})">[Pesada: DB ${escapeHtml(dbPesada)}]</span>`;
          } else {
            danoHtml = `<strong>${escapeHtml(danoBaseStr)} + DB</strong> <span style="font-size: 11px; color: var(--muted);" title="Modificação Pesada: arma sem DB passa a adicionar + DB (${dbAtual})">[DB: ${escapeHtml(dbAtual)}]</span>`;
          }
        }
        detailsStr += ` | Dano: ${danoHtml}${arma.danoTipo && arma.danoTipo !== "-" ? ` (${escapeHtml(arma.danoTipo)})` : ""}`;
      }
      if (arma.alc && arma.alc !== "-") detailsStr += ` | Alc: <strong>${escapeHtml(arma.alc)}</strong>`;
      if (arma.atq && arma.atq !== "-") detailsStr += ` | Atq: <strong>${escapeHtml(String(arma.atq))}</strong>`;
      if (arma.fa && arma.fa !== "-") detailsStr += ` | Fa: <strong>${escapeHtml(String(arma.fa))}</strong>`;
      detailsStr += ` | Peso: <strong>${pesoExibido} kg</strong>${temPesada ? ' <span style="font-size: 10px; color: var(--muted);">(2× Pesada)</span>' : ""}`;

      const munMax = parseInt(arma.munMax) || 0;
      const isAtaqueDisparo = munMax > 0;
      const curMun = arma.mun !== undefined ? parseInt(arma.mun) || 0 : munMax;
      const pentes = arma.pentes !== undefined ? parseInt(arma.pentes) || 0 : 1;
      const totalBalas = curMun + (pentes * munMax);
      const pesoBalas = totalBalas * 0.01;

      let controlsHtml = `
        <div class="item-card-controls" style="flex-wrap: wrap; gap: 8px; margin-top: 6px;">
          <label>Qtd:
            <input type="number" min="1" value="${arma.qtd || 1}" ${isReadOnly ? "disabled" : ""} onchange="window.alterarQuantidadeArma(${index}, this.value)" style="width: 40px;" />
          </label>
      `;

      if (isAtaqueDisparo) {
        controlsHtml += `
          <label style="margin-left: 4px;">Balas no Pente:
            <input type="number" min="0" max="${munMax}" value="${curMun}" ${isReadOnly ? "disabled" : ""} onchange="window.alterarMunicaoArma(${index}, this.value)" style="width: 45px;" />
            / ${munMax}
          </label>
          <label style="margin-left: 4px;">Pentes Extras:
            <input type="number" min="0" value="${pentes}" ${isReadOnly ? "disabled" : ""} onchange="window.alterarPentesArma(${index}, this.value)" style="width: 45px;" />
          </label>
        `;
      }

      controlsHtml += `</div>`;

      if (isAtaqueDisparo) {
        controlsHtml += `
          <div style="font-size: 11px; color: var(--muted); margin-top: 4px;">
            Munição total: <strong>${totalBalas} balas</strong> (${pesoBalas.toFixed(2)} kg)
          </div>
        `;
      }

      const modsList = Array.isArray(arma.melhorias) ? arma.melhorias : [];
      const upgradesHtml = `
        <div class="item-card-upgrades" style="margin-top: 6px; padding-top: 4px; border-top: 1px dashed rgba(128,128,128,0.2); font-size: 11px;">
          <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px;">
            <span><strong>Modificações:</strong></span>
            ${!isReadOnly ? `
              <select onchange="if(this.value){window.adicionarModificacaoArma(${index}, this.value); this.value='';}" style="font-size: 11px; padding: 1px 4px; height: 22px; width: auto; max-width: 175px;">
                <option value="">+ Modificação...</option>
                ${(REGRAS.modificacoesArmas || []).filter(mod => !modsList.includes(mod.nome)).map(mod => `
                  <option value="${escapeHtml(mod.nome)}">${escapeHtml(mod.nome)} (${mod.id === "pesada" ? "2× peso" : `${mod.peso >= 0 ? "+" : ""}${mod.peso}kg`})</option>
                `).join("")}
              </select>
            ` : ""}
          </div>
          <div style="margin-top: 4px; display: flex; flex-wrap: wrap; gap: 4px;">
            ${modsList.length > 0 ? modsList.map(m => `
              <span style="display: inline-flex; align-items: center; gap: 4px; background: rgba(0,0,0,0.06); padding: 1px 6px; border-radius: 3px; font-size: 10px;">
                ${escapeHtml(m)}
                ${!isReadOnly ? `<span onclick="window.removerModificacaoArma(${index}, '${escapeHtml(m)}')" style="cursor: pointer; font-weight: bold; color: #ff5252; margin-left: 2px;" title="Remover">×</span>` : ""}
              </span>
            `).join("") : '<span style="color: var(--muted); font-style: italic; font-size: 10px;">Nenhuma modificação anexada.</span>'}
          </div>
        </div>
      `;

      card.innerHTML = `
        <div class="item-card-header">
          <span class="item-card-title">${escapeHtml(arma.nome)}</span>
          ${isReadOnly ? "" : `
            <div class="item-card-actions">
              <button type="button" class="item-card-edit" onclick="window.editarArma(${index})">Editar</button>
              <button type="button" class="item-card-remove" onclick="window.removerArma(${index})">Remover</button>
            </div>
          `}
        </div>
        <div class="item-card-details">${detailsStr}</div>
        ${upgradesHtml}
        ${controlsHtml}
      `;
      container.appendChild(card);
    });
  }

  function renderizarEquipamentos() {
    const container = document.getElementById("inventario-equipamentos-lista");
    if (!container) return;

    // Preservar estado aberto das gavetas de descrição
    const openIndexes = new Set();
    container.querySelectorAll(".interactive-item-card").forEach((c, i) => {
      if (c.querySelector("details")?.open) openIndexes.add(i);
    });

    container.innerHTML = "";

    const equipamentos = Array.isArray(agenteAtual?.inventario?.equipamentos) ? agenteAtual.inventario.equipamentos : [];
    if (equipamentos.length === 0) {
      container.innerHTML = '<p style="color: var(--muted); font-style: italic; font-size: 11px; margin: 0;">Nenhum equipamento no inventário.</p>';
      return;
    }

    equipamentos.forEach((eq, index) => {
      const card = document.createElement("div");
      card.className = "interactive-item-card";

      let detailsStr = `Categoria: <strong>${escapeHtml(eq.categoria || eq.tipo || "Geral")}</strong> | Peso: <strong>${eq.peso} kg</strong>`;
      if (eq.preco != null && eq.preco !== "") detailsStr += ` | Preço: <strong>${eq.preco} €</strong>`;
      if (eq.rd != null && eq.rd !== "" && Number(eq.rd) > 0) detailsStr += ` | RD: <strong>${eq.rd}</strong>`;
      if (eq.dano) detailsStr += ` | Dano: <strong>${escapeHtml(eq.dano)}</strong>`;

      let controlsHtml = `
        <div class="item-card-controls">
          <label>Qtd:
            <input type="number" min="1" value="${eq.qtd || 1}" ${isReadOnly ? "disabled" : ""} onchange="window.alterarQuantidadeEquipamento(${index}, this.value)" style="width: 40px;" />
          </label>
        </div>
      `;

      const hasDesc = !!(eq.desc || eq.descricao);
      const descHtml = hasDesc ? `
        <details class="item-card-collapse" ${openIndexes.has(index) ? "open" : ""}>
          <summary>Ver Descrição ▾</summary>
          <div class="item-card-collapse-content">${escapeHtml(eq.desc || eq.descricao)}</div>
        </details>
      ` : "";

      card.innerHTML = `
        <div class="item-card-header">
          <span class="item-card-title">${escapeHtml(eq.nome)}</span>
          ${isReadOnly ? "" : `
            <div class="item-card-actions">
              <button type="button" class="item-card-edit" onclick="window.editarEquipamento(${index})">Editar</button>
              <button type="button" class="item-card-remove" onclick="window.removerEquipamento(${index})">Remover</button>
            </div>
          `}
        </div>
        <div class="item-card-details">${detailsStr}</div>
        ${descHtml}
        ${controlsHtml}
      `;
      container.appendChild(card);
    });
  }

  function renderizarBensMateriais() {
    const container = document.getElementById("recursos-bens_materiais-lista");
    if (!container) return;

    // Preservar estado aberto das gavetas de melhorias
    const openIndexes = new Set();
    container.querySelectorAll(".interactive-item-card").forEach((c, i) => {
      if (c.querySelector("details")?.open) openIndexes.add(i);
    });

    container.innerHTML = "";

    const bens = Array.isArray(agenteAtual?.recursos?.bens_materiais) ? agenteAtual.recursos.bens_materiais : [];
    if (bens.length === 0) {
      container.innerHTML = '<p style="color: var(--muted); font-style: italic; font-size: 11px; margin: 0;">Nenhum bem material registrado.</p>';
      return;
    }

    bens.forEach((bem, index) => {
      const card = document.createElement("div");
      card.className = "interactive-item-card";

      const isMoradia = bem.tipo === "moradia";
      let detailsStr = "";
      if (isMoradia) {
        detailsStr = `Tipo: <strong>Moradia</strong> | Custo: <strong>${(bem.preco || 0).toLocaleString('pt-PT')} €</strong>`;
      } else if (bem.tipo === "veiculo") {
        const catVeic = bem.categoria ? ` (${escapeHtml(bem.categoria)})` : "";
        detailsStr = `Tipo: <strong>Veículo${catVeic}</strong> | Velocidade: <strong>${bem.velocidade || "N/A"}</strong>${bem.passageiros ? ` | Passageiros: <strong>${bem.passageiros}</strong>` : ""} | Custo: <strong>${(bem.preco || 0).toLocaleString('pt-PT')} €</strong>`;
      } else {
        detailsStr = `Tipo: <strong>${escapeHtml(bem.tipo || "Bem Material")}</strong> | Custo: <strong>${(bem.preco || 0).toLocaleString('pt-PT')} €</strong>`;
      }

      let upgradesHtml = "";
      if (isMoradia && !isReadOnly) {
        const activeUpgrades = Array.isArray(bem.upgrades) ? bem.upgrades : [];
        const totalMel = (REGRAS.melhoriasMoradia || []).length;
        const summaryText = activeUpgrades.length > 0
          ? `⚙️ Melhorias (${activeUpgrades.length}/${totalMel}): ${escapeHtml(activeUpgrades.join(", "))} ▾`
          : `⚙️ Adicionar Melhorias (0 ativas) ▾`;

        upgradesHtml = `
          <details class="item-card-collapse" ${openIndexes.has(index) ? "open" : ""}>
            <summary>${summaryText}</summary>
            <div class="item-card-collapse-content" style="margin-top: 4px; max-height: 240px; overflow-y: auto; padding-right: 4px;">
              <div style="font-weight: bold; margin-bottom: 6px; font-size: 10.5px;">Melhorias da Moradia:</div>
              <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 6px;">
        `;
        (REGRAS.melhoriasMoradia || []).forEach(mel => {
          const checked = activeUpgrades.includes(mel.nome) ? "checked" : "";
          upgradesHtml += `
            <label style="display: inline-flex; align-items: center; gap: 4px; font-size: 10.5px; cursor: pointer;">
              <input type="checkbox" ${checked} onchange="window.toggleMoradiaUpgrade(${index}, '${escapeHtml(mel.nome)}', this.checked)" />
              <span>${escapeHtml(mel.nome)} <small style="color: var(--muted, #888);">(${(mel.preco || 0).toLocaleString('pt-PT')}€)</small></span>
            </label>
          `;
        });
        upgradesHtml += `</div></div></details>`;
      } else if (isMoradia && Array.isArray(bem.upgrades) && bem.upgrades.length > 0) {
        upgradesHtml = `
          <div class="item-card-upgrades" style="margin-top: 4px; font-size: 11px;">
            <strong>Melhorias:</strong> ${bem.upgrades.map(u => `<span class="item-card-upgrade-tag">${escapeHtml(u)}</span>`).join("")}
          </div>
        `;
      }

      card.innerHTML = `
        <div class="item-card-header">
          <span class="item-card-title">${escapeHtml(bem.nome)}</span>
          ${isReadOnly ? "" : `
            <div class="item-card-actions">
              <button type="button" class="item-card-edit" onclick="window.editarBemMaterial(${index})">Editar</button>
              <button type="button" class="item-card-remove" onclick="window.removerBemMaterial(${index})">Remover</button>
            </div>
          `}
        </div>
        <div class="item-card-details">${detailsStr}</div>
        ${upgradesHtml}
      `;
      container.appendChild(card);
    });
  }

  function renderizarHabilidadesPoderes() {
    const container = document.getElementById("habilidades-lista-container");
    if (!container) return;
    container.innerHTML = "";

    const lista = Array.isArray(agenteAtual?.habilidades?.lista) ? agenteAtual.habilidades.lista : [];
    if (lista.length === 0) {
      container.innerHTML = '<p style="color: var(--muted); font-style: italic; font-size: 11px; margin: 0;">Nenhuma habilidade ou poder registrado.</p>';
      return;
    }

    lista.forEach((item, index) => {
      const card = document.createElement("div");
      card.className = "interactive-item-card";

      const isPoder = item.tipo === "poder";
      const afinidadeAtiva = isPoder && !!item.afinidadeAtiva;
      let typeStr = isPoder
        ? `Poder de Incógnita - ${item.vertente}`
        : item.categoria === "Banda"
          ? `Habilidade de Banda (Equipe)`
          : `Habilidade - ${item.categoria}`;
      if (item.custo && item.custo !== "-") typeStr += ` | Custo: ${item.custo}`;

      let extraInfoHtml = "";
      if (isPoder) {
        const isChecked = afinidadeAtiva;
        const textoAfinidade = item.afinidade ? item.afinidade : "Versão com afinidade";
        extraInfoHtml = `
          <div class="item-card-afinidade ${isChecked ? 'afinidade-ativa' : ''}">
            <label class="afinidade-toggle-label" style="cursor: ${isReadOnly ? 'default' : 'pointer'};">
              <input type="checkbox" class="afinidade-checkbox" ${isChecked ? "checked" : ""} ${isReadOnly ? "disabled" : ""} onchange="window.alternarAfinidadePoder(${index}, this.checked)" title="Marcar/Desmarcar Afinidade" />
              <span class="afinidade-text">
                <strong>Afinidade:</strong> ${escapeHtml(textoAfinidade)}
              </span>
            </label>
          </div>
        `;
      } else if (!isPoder && item.requisito && item.requisito !== "-") {
        extraInfoHtml = `<div class="item-card-requisito" style="font-size:10px; margin-top:4px;"><strong>Requisito:</strong> ${escapeHtml(item.requisito)}</div>`;
      }

      // Badge visual dinâmico para habilidades de status
      let badgeStatHtml = "";
      const nomeLower = String(item.nome || "").toLowerCase();
      const idLower = String(item.id || "").toLowerCase();
      const alvoLower = String(item.atributoAlvo || "").toLowerCase();

      if (idLower.includes("tatuagem_arrepiante") || nomeLower.includes("tatuagem arrepiante")) {
        badgeStatHtml = `<span class="habilidade-stat-badge" style="background: rgba(231, 76, 60, 0.15); color: #e74c3c; border: 1px solid rgba(231, 76, 60, 0.3); padding: 1px 6px; border-radius: 4px; font-size: 10px; font-weight: bold; margin-left: 6px;">PD Travado em 1</span>`;
      } else if (idLower.includes("vitalidade") || nomeLower.includes("vitalidade")) {
        const tier = (idLower.includes("soberana") || nomeLower.includes("soberana")) ? 3 : ((idLower.includes("reforcada") || nomeLower.includes("reforcada") || nomeLower.includes("reforçada")) ? 2 : 1);
        const divisor = tier === 3 ? 10 : (tier === 2 ? 15 : 20);
        let attr = alvoLower || (nomeLower.includes("vigor") ? "vigor" : (nomeLower.includes("corpo") ? "corpo" : "vigor"));
        const valAttr = parseInt(agenteAtual?.atributos?.[attr]) || 0;
        const pts = Math.floor(valAttr / divisor);
        const attrLabel = attr === "corpo" ? "Corpo" : "Vigor";
        badgeStatHtml = `<span class="habilidade-stat-badge" style="background: rgba(220, 53, 69, 0.15); color: #dc3545; border: 1px solid rgba(220, 53, 69, 0.35); padding: 1px 6px; border-radius: 4px; font-size: 10px; font-weight: bold; margin-left: 6px;">+${pts} PV (${attrLabel}: ${valAttr})</span>`;
      } else if (idLower.includes("dedicacao") || idLower.includes("dedicação") || nomeLower.includes("dedicacao") || nomeLower.includes("dedicação")) {
        const tier = (idLower.includes("soberana") || nomeLower.includes("soberana")) ? 3 : ((idLower.includes("insistente") || nomeLower.includes("insistente")) ? 2 : 1);
        const divisor = tier === 3 ? 10 : (tier === 2 ? 15 : 20);
        let attr = alvoLower || (nomeLower.includes("sabedoria") ? "sabedoria" : "inteligencia");
        const valAttr = parseInt(agenteAtual?.atributos?.[attr]) || 0;
        const pts = Math.floor(valAttr / divisor);
        const attrLabel = attr === "sabedoria" ? "Sabedoria" : "Intelecto";
        badgeStatHtml = `<span class="habilidade-stat-badge" style="background: rgba(30, 144, 255, 0.15); color: #1e90ff; border: 1px solid rgba(30, 144, 255, 0.35); padding: 1px 6px; border-radius: 4px; font-size: 10px; font-weight: bold; margin-left: 6px;">+${pts} PD (${attrLabel}: ${valAttr})</span>`;
      }

      card.innerHTML = `
        <div class="item-card-header">
          <span class="item-card-title">${escapeHtml(item.nome)}${badgeStatHtml}${afinidadeAtiva ? ' <span class="afinidade-badge">✦ AFINIDADE</span>' : ''}</span>
          ${isReadOnly ? "" : `
            <div class="item-card-actions">
              <button type="button" class="item-card-edit" onclick="window.editarHabilidadePoder(${index})">Editar</button>
              <button type="button" class="item-card-remove" onclick="window.removerHabilidadePoder(${index})">Remover</button>
            </div>
          `}
        </div>
        <div class="item-card-details">${typeStr}</div>
        <div class="item-card-desc">${escapeHtml(item.descricao)}</div>
        ${extraInfoHtml}
      `;
      container.appendChild(card);
    });
  }

  function renderizarRituais() {
    const container = document.getElementById("habilidades-rituais-lista");
    if (!container) return;
    container.innerHTML = "";

    const rituais = Array.isArray(agenteAtual?.habilidades?.rituais) ? agenteAtual.habilidades.rituais : [];
    if (rituais.length === 0) {
      container.innerHTML = '<p style="color: var(--muted); font-style: italic; font-size: 11px; margin: 0;">Nenhum ritual adicionado.</p>';
      return;
    }

    rituais.forEach((rit, index) => {
      const card = document.createElement("div");
      card.className = "interactive-item-card";

      let detailsStr = `Ritual ${rit.circulo} | Aspecto: ${rit.aspecto}`;
      if (rit.custo) detailsStr += ` | Custo: ${rit.custo}`;
      if (rit.alc && rit.alc !== "-") detailsStr += ` | Alcance: ${rit.alc}`;
      if (rit.target && rit.target !== "-") detailsStr += ` | Alvo: ${rit.target}`;
      if (rit.duracao && rit.duracao !== "-") detailsStr += ` | Duração: ${rit.duracao}`;
      if (rit.resistencia && rit.resistencia !== "-") detailsStr += ` | Resistência: ${rit.resistencia}`;
      if (rit.condicao && rit.condicao !== "-") detailsStr += ` | Condição: ${rit.condicao}`;

      card.innerHTML = `
        <div class="item-card-header">
          <span class="item-card-title">${rit.nome}</span>
          ${isReadOnly ? "" : `
            <div class="item-card-actions">
              <button type="button" class="item-card-edit" onclick="window.editarRitual(${index})">Editar</button>
              <button type="button" class="item-card-remove" onclick="window.removerRitual(${index})">Remover</button>
            </div>
          `}
        </div>
        <div class="item-card-details">${detailsStr}</div>
        <div class="item-card-desc">${rit.desc}</div>
      `;
      container.appendChild(card);
    });
  }

  function renderizarTudoInterativo() {
    renderizarTraumas();
    renderizarArmas();
    renderizarEquipamentos();
    renderizarBensMateriais();
    renderizarHabilidadesPoderes();
    renderizarRituais();
    calcularEAtualizarCargaESpeed();
  }

  let currentModalType = "";

  window.abrirModalSelecao = (tipo) => {
    if (isReadOnly) return;
    currentModalType = tipo;
    
    const modal = document.getElementById("regras-selecao-modal");
    const title = document.getElementById("modal-selecao-title");
    const searchInput = document.getElementById("modal-selecao-search");
    const filterSelect = document.getElementById("modal-selecao-filter");

    if (!modal) return;

    searchInput.value = "";
    searchInput.placeholder = "Fobia, Mania, Ferimento, Maldição, Habilidade, Poder, Ritual";
    filterSelect.innerHTML = '<option value="">Todos</option>';
    
    if (tipo === "fobia" || tipo === "mania" || tipo === "ferimento" || tipo === "maldicao") {
      if (tipo === "fobia") title.textContent = "Adicionar Fobia";
      else if (tipo === "mania") title.textContent = "Adicionar Mania";
      else if (tipo === "ferimento") title.textContent = "Adicionar Ferimento Grave";
      else if (tipo === "maldicao") title.textContent = "Adicionar Maldição do Véu";

      filterSelect.style.display = "block";
      filterSelect.innerHTML = "";
      const traumaOptions = [
        { val: "todas", label: "Todas as Opções" },
        { val: "fobia", label: "Fobias" },
        { val: "mania", label: "Manias" },
        { val: "ferimento", label: "Ferimentos Graves" },
        { val: "maldicao", label: "Maldições do Véu" }
      ];
      traumaOptions.forEach(optData => {
        const opt = document.createElement("option");
        opt.value = optData.val;
        opt.textContent = optData.label;
        filterSelect.appendChild(opt);
      });
      filterSelect.value = tipo;
    } else if (tipo === "habilidade") {
      title.textContent = "Adicionar Habilidade";
      filterSelect.style.display = "block";
      const cats = ["Combate", "Físico", "Intelectual", "Social", "Véu", "Banda"];
      cats.forEach(c => {
        const opt = document.createElement("option");
        opt.value = c;
        opt.textContent = c;
        filterSelect.appendChild(opt);
      });
    } else if (tipo === "poder") {
      title.textContent = "Adicionar Poder de Incógnita";
      filterSelect.style.display = "block";
      const vertentes = ["Uncanny", "Paranoia", "Angústia", "Selvagem", "Nesting", "Erradicação", "Opressão", "Áurea"];
      vertentes.forEach(v => {
        const opt = document.createElement("option");
        opt.value = v;
        opt.textContent = v;
        filterSelect.appendChild(opt);
      });
    } else if (tipo === "ritual") {
      title.textContent = "Adicionar Ritual";
      filterSelect.style.display = "block";
      const circulos = ["Básico", "Soberano", "Absoluto"];
      circulos.forEach(c => {
        const opt = document.createElement("option");
        opt.value = c;
        opt.textContent = c;
        filterSelect.appendChild(opt);
      });
    } else if (tipo === "arma") {
      title.textContent = "Adicionar Arma";
      filterSelect.style.display = "block";
      const catsArmas = [
        { val: "", label: "Todas as Armas" },
        { val: "Corpo a Corpo - Leve", label: "Corpo a Corpo - Leve" },
        { val: "Corpo a Corpo - Pesada", label: "Corpo a Corpo - Pesada" },
        { val: "Distância - Leve", label: "Distância - Leve" },
        { val: "Distância - Pesada", label: "Distância - Pesada" },
        { val: "Arma Amaldiçoada (Véu)", label: "Armas do Véu" }
      ];
      catsArmas.forEach(c => {
        const opt = document.createElement("option");
        opt.value = c.val;
        opt.textContent = c.label;
        filterSelect.appendChild(opt);
      });
    } else if (tipo === "equipamento") {
      title.textContent = "Adicionar Equipamento";
      filterSelect.style.display = "block";
      const cats = [
        { val: "", label: "Todos os Equipamentos" },
        { val: "explosivos", label: "Explosivos" },
        { val: "gerais", label: "Equipamentos Gerais" },
        { val: "vestimentas", label: "Vestimentas e Proteções" },
        { val: "veu", label: "Equipamentos do Véu" }
      ];
      cats.forEach(c => {
        const opt = document.createElement("option");
        opt.value = c.val;
        opt.textContent = c.label;
        filterSelect.appendChild(opt);
      });
    } else if (tipo === "moradia") {
      title.textContent = "Adicionar Moradia";
      filterSelect.style.display = "none";
    } else if (tipo === "veiculo") {
      title.textContent = "Adicionar Veículo";
      filterSelect.style.display = "block";
      const catsVeiculos = [
        { val: "", label: "Todos os Veículos" },
        { val: "Aéreos", label: "Aéreos" },
        { val: "Ágeis", label: "Ágeis" },
        { val: "Aquáticos", label: "Aquáticos" },
        { val: "Gerais", label: "Gerais" },
        { val: "Leves", label: "Leves" },
        { val: "Pesados", label: "Pesados" },
        { val: "Rurais", label: "Rurais" }
      ];
      catsVeiculos.forEach(c => {
        const opt = document.createElement("option");
        opt.value = c.val;
        opt.textContent = c.label;
        filterSelect.appendChild(opt);
      });
    }

    const btnCustom = document.getElementById("modal-selecao-btn-custom");
    if (btnCustom) {
      if (["fobia", "mania", "ferimento", "maldicao", "habilidade", "poder", "ritual", "arma", "equipamento", "moradia", "veiculo"].includes(tipo)) {
        btnCustom.style.display = "flex";
        btnCustom.textContent = tipo === "ritual"
          ? "+ Criar Ritual Próprio"
          : (tipo === "habilidade"
            ? "+ Criar Habilidade Própria"
            : (tipo === "poder"
              ? "+ Criar Poder Próprio"
              : (tipo === "maldicao"
                ? "+ Criar Maldição Própria"
                : (tipo === "arma"
                  ? "+ Criar Arma Própria"
                  : (tipo === "equipamento"
                    ? "+ Criar Equipamento Próprio"
                    : (tipo === "moradia"
                      ? "+ Criar Moradia Própria"
                      : (tipo === "veiculo"
                        ? "+ Criar Veículo Próprio"
                        : "+ Criar Próprio")))))));
        btnCustom.onclick = () => {
          modal.classList.add("hidden");
          if (tipo === "fobia" || tipo === "mania" || tipo === "ferimento" || tipo === "maldicao") {
            abrirEditorTrauma(-1, tipo);
          } else if (tipo === "habilidade" || tipo === "poder") {
            abrirEditorHabilidadePoder(-1, tipo);
          } else if (tipo === "ritual") {
            abrirEditorRitual(-1);
          } else if (tipo === "arma") {
            abrirEditorArma(-1);
          } else if (tipo === "equipamento") {
            abrirEditorEquipamento(-1);
          } else if (tipo === "moradia" || tipo === "veiculo") {
            abrirEditorBemMaterial(-1, tipo);
          }
        };
      } else {
        btnCustom.style.display = "none";
      }
    }

    filtrarItensModal();
    modal.classList.remove("hidden");
    setTimeout(() => {
      if (searchInput) {
        searchInput.focus();
        searchInput.select();
      }
    }, 60);
  };

  function normalizarTexto(str) {
    if (!str) return "";
    return String(str)
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim();
  }

  function filtrarItensModal() {
    const searchInput = document.getElementById("modal-selecao-search");
    const rawQuery = searchInput?.value || "";
    const filterVal = document.getElementById("modal-selecao-filter")?.value || "";
    const body = document.getElementById("modal-selecao-body");
    if (!body) return;
    body.innerHTML = "";

    let items = [];

    if (currentModalType === "fobia" || currentModalType === "mania" || currentModalType === "ferimento" || currentModalType === "maldicao") {
      const mode = (filterVal && ["fobia", "mania", "ferimento", "maldicao", "todas"].includes(filterVal)) ? filterVal : currentModalType;
      const modalTitle = document.getElementById("modal-selecao-title");
      if (modalTitle) {
        if (mode === "mania") modalTitle.textContent = "Adicionar Mania";
        else if (mode === "ferimento") modalTitle.textContent = "Adicionar Ferimento Grave";
        else if (mode === "maldicao") modalTitle.textContent = "Adicionar Maldição do Véu";
        else if (mode === "todas") modalTitle.textContent = "Adicionar Fobia, Mania, Ferimento ou Maldição";
        else modalTitle.textContent = "Adicionar Fobia";
      }

      const fobiaList = (REGRAS.fobias || []).map(f => ({
        id: f.id,
        nome: f.fobia,
        descricao: f.fobia_desc,
        detalhes: `Fobia (d100: #${f.id})`,
        tipo: "fobia",
        type: "fobia"
      }));

      const maniaList = (REGRAS.fobias || []).map(f => ({
        id: f.id,
        nome: f.mania,
        descricao: f.mania_desc,
        detalhes: `Mania (d100: #${f.id})`,
        tipo: "mania",
        type: "mania"
      }));

      const ferimentoList = (REGRAS.ferimentos || []).map(f => ({
        ...f,
        detalhes: `Ferimento Grave (d100: #${f.id})`,
        tipo: "ferimento",
        type: "ferimento"
      }));

      const maldicaoList = (REGRAS.maldicoes || []).map(m => ({
        id: m.id,
        nome: m.nome,
        descricao: m.efeito || m.desc,
        detalhes: `Maldição do Véu (d100: #${m.id})`,
        tipo: "maldicao",
        type: "maldicao"
      }));

      if (mode === "mania") items = maniaList;
      else if (mode === "ferimento") items = ferimentoList;
      else if (mode === "maldicao") items = maldicaoList;
      else if (mode === "todas") items = [...fobiaList, ...maniaList, ...ferimentoList, ...maldicaoList];
      else items = fobiaList;
    } else if (currentModalType === "habilidade") {
      items = REGRAS.habilidades.map(h => ({ ...h, type: "habilidade" }));
      if (filterVal) {
        items = items.filter(h => h.categoria === filterVal);
      }
    } else if (currentModalType === "poder") {
      items = REGRAS.poderes.map(p => ({ ...p, type: "poder" }));
      if (filterVal) {
        items = items.filter(p => p.vertente === filterVal);
      }
    } else if (currentModalType === "ritual") {
      items = REGRAS.rituais.map(r => ({ ...r, type: "ritual" }));
      if (filterVal) {
        items = items.filter(r => r.circulo === filterVal);
      }
    } else if (currentModalType === "arma") {
      items = (REGRAS.armas || []).map(a => ({ ...a, eqType: "armas", category: "Arma" }));
      if (filterVal) {
        items = items.filter(a => a.categoria === filterVal || a.tipo === filterVal);
      }
    } else if (currentModalType === "equipamento") {
      const explosivos = (REGRAS.explosivos || []).map(e => ({ ...e, eqType: "explosivos", category: "Explosivo" }));
      const gerais = (REGRAS.equipamentosGerais || []).map(g => ({ ...g, eqType: "gerais", category: "Equipamento Geral" }));
      const vestimentas = (REGRAS.vestimentas || []).map(v => ({ ...v, eqType: "vestimentas", category: "Vestimenta" }));
      const veu = (REGRAS.equipamentosVeu || []).map(v => ({ ...v, eqType: "veu", category: "Equipamento do Véu" }));

      if (filterVal === "explosivos") items = explosivos;
      else if (filterVal === "gerais") items = gerais;
      else if (filterVal === "vestimentas") items = vestimentas;
      else if (filterVal === "veu") items = veu;
      else {
        items = [...explosivos, ...gerais, ...vestimentas, ...veu];
      }
    } else if (currentModalType === "moradia") {
      items = REGRAS.moradias.map(m => ({ ...m, type: "moradia" }));
    } else if (currentModalType === "veiculo") {
      items = REGRAS.veiculos.map(v => ({ ...v, type: "veiculo" }));
      if (filterVal) {
        items = items.filter(v => v.tipo === filterVal);
      }
    }

    const queryNorm = normalizarTexto(rawQuery);
    if (queryNorm) {
      const termos = queryNorm.split(/\s+/).filter(Boolean);
      items = items.filter(item => {
        const pool = normalizarTexto([
          item.nome,
          item.descricao,
          item.desc,
          item.efeito,
          item.detalhes,
          item.categoria,
          item.vertente,
          item.circulo,
          item.aspecto,
          item.custo,
          item.requisito,
          item.afinidade,
          item.tipo,
          item.type,
          item.dano,
          item.danoTipo,
          item.alc,
          item.id != null ? `${item.id} #${item.id}` : ""
        ].filter(Boolean).join(" "));

        return termos.every(termo => pool.includes(termo));
      });
    }

    if (items.length === 0) {
      body.innerHTML = `
        <div style="text-align: center; padding: 28px 12px; color: var(--muted);">
          <p style="font-size: 14px; margin: 0 0 6px 0;">Nenhum item encontrado para <strong>"${escapeHtml(rawQuery)}"</strong>.</p>
          <p style="font-size: 12px; font-style: italic; margin: 0;">Podes usar o botão <strong>"+ Criar Próprio"</strong> acima para adicionares o teu próprio item!</p>
        </div>
      `;
      return;
    }

    items.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = "modal-list-item";

      let detailsStr = "";
      let descStr = item.descricao || item.desc || item.efeito || "";

      if (currentModalType === "habilidade") {
        detailsStr = `Categoria: ${item.categoria} | Custo: ${item.custo}`;
        if (item.requisito && item.requisito !== "-") detailsStr += ` | Requisito: ${item.requisito}`;
      } else if (currentModalType === "poder") {
        detailsStr = `Vertente: ${item.vertente} | Custo: ${item.custo}`;
        if (item.afinidade) detailsStr += ` | Afinidade: ${item.afinidade}`;
      } else if (currentModalType === "ritual") {
        detailsStr = `Circulo: ${item.circulo} | Aspecto: ${item.aspecto} | Custo: ${item.custo}`;
        if (item.condicao && item.condicao !== "-") detailsStr += ` | Condição: ${item.condicao}`;
      } else if (currentModalType === "arma" || (currentModalType === "equipamento" && item.category === "Arma")) {
        detailsStr = `Tipo: <strong>${item.categoria || item.tipo}</strong> | Dano: <strong>${item.dano}</strong>${item.danoTipo ? ` (${item.danoTipo})` : ""} | Alc: <strong>${item.alc}</strong> | Atq: <strong>${item.atq}</strong> | Peso: <strong>${item.peso} kg</strong>`;
        if (item.fa && item.fa !== "-") detailsStr += ` | Fa: <strong>${item.fa}</strong>`;
        if (item.mun && item.mun !== "-") detailsStr += ` | Mun: <strong>${item.mun}</strong>`;
        descStr = ""; // Armas não possuem descrição nas regras oficiais
      } else if (currentModalType === "equipamento") {
        detailsStr = `Categoria: <strong>${item.category || item.cat || "Geral"}</strong> | Peso: <strong>${item.peso} kg</strong>`;
        if (item.preco != null) detailsStr += ` | Preço: <strong>${item.preco} €</strong>`;
        if (item.rd != null && item.rd !== "" && Number(item.rd) > 0) detailsStr += ` | RD: <strong>${item.rd}</strong>`;
        if (item.dano) detailsStr += ` | Dano: <strong>${item.dano}</strong>`;
      } else if (currentModalType === "moradia") {
        detailsStr = `Tipo: <strong>Moradia</strong> | Custo: <strong>${(item.preco || 0).toLocaleString('pt-PT')} €</strong>`;
      } else if (currentModalType === "veiculo") {
        detailsStr = `Tipo: <strong>${escapeHtml(item.tipo || "Veículo")}</strong> | Velocidade: <strong>${item.velocidade || "N/A"}</strong>${item.passageiros ? ` | Passageiros: <strong>${item.passageiros}</strong>` : ""} | Custo: <strong>${(item.preco || 0).toLocaleString('pt-PT')} €</strong>`;
      } else if (item.detalhes) {
        detailsStr = item.detalhes;
      }

      const isVitalidade = ["vitalidade_melhorada", "vitalidade_reforcada", "vitalidade_soberana"].includes(item.id);
      const isDedicacao = ["dedicacao", "dedicacao_insistente", "dedicacao_soberana"].includes(item.id);

      let buttonsHtml = '<button type="button" class="modal-list-item-btn">+ Adicionar</button>';
      if (isVitalidade) {
        buttonsHtml = `
          <div style="display: flex; gap: 6px;">
            <button type="button" class="modal-list-item-btn btn-add-vig" style="background: #dc3545; border-color: #dc3545; padding: 4px 8px; font-size: 11px;" title="Adicionar com foco em Vigor">+ Vigor</button>
            <button type="button" class="modal-list-item-btn btn-add-cor" style="background: #dc3545; border-color: #dc3545; padding: 4px 8px; font-size: 11px;" title="Adicionar com foco em Corpo">+ Corpo</button>
          </div>
        `;
      } else if (isDedicacao) {
        buttonsHtml = `
          <div style="display: flex; gap: 6px;">
            <button type="button" class="modal-list-item-btn btn-add-int" style="background: #1e90ff; border-color: #1e90ff; padding: 4px 8px; font-size: 11px;" title="Adicionar com foco em Intelecto">+ Intelecto</button>
            <button type="button" class="modal-list-item-btn btn-add-sab" style="background: #1e90ff; border-color: #1e90ff; padding: 4px 8px; font-size: 11px;" title="Adicionar com foco em Sabedoria">+ Sabedoria</button>
          </div>
        `;
      }

      row.innerHTML = `
        <div class="modal-list-item-header">
          <span class="modal-list-item-title">${escapeHtml(item.nome)}</span>
          ${buttonsHtml}
        </div>
        ${detailsStr ? `<div class="modal-list-item-details">${detailsStr}</div>` : ""}
        ${descStr ? `<div class="modal-list-item-desc">${escapeHtml(descStr)}</div>` : ""}
      `;

      if (isVitalidade) {
        const btnVig = row.querySelector(".btn-add-vig");
        const btnCor = row.querySelector(".btn-add-cor");
        if (btnVig) {
          btnVig.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            adicionarItem({ ...item, nome: `${item.nome} (Vigor)`, atributoAlvo: "vigor" });
          };
        }
        if (btnCor) {
          btnCor.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            adicionarItem({ ...item, nome: `${item.nome} (Corpo)`, atributoAlvo: "corpo" });
          };
        }
      } else if (isDedicacao) {
        const btnInt = row.querySelector(".btn-add-int");
        const btnSab = row.querySelector(".btn-add-sab");
        if (btnInt) {
          btnInt.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            adicionarItem({ ...item, nome: `${item.nome} (Intelecto)`, atributoAlvo: "inteligencia" });
          };
        }
        if (btnSab) {
          btnSab.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            adicionarItem({ ...item, nome: `${item.nome} (Sabedoria)`, atributoAlvo: "sabedoria" });
          };
        }
      } else {
        const btnAdd = row.querySelector(".modal-list-item-btn");
        if (btnAdd) {
          btnAdd.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            adicionarItem(item);
          };
        }
      }

      body.appendChild(row);
    });
  }

  function adicionarItem(item) {
    if (isReadOnly) return;
    if (!agenteAtual) agenteAtual = criarAgenteEmBranco("Agente");

    try {
      if (currentModalType === "fobia" || currentModalType === "mania" || currentModalType === "ferimento" || currentModalType === "maldicao") {
        if (!agenteAtual.perfil) agenteAtual.perfil = { traumas: [] };
        if (!Array.isArray(agenteAtual.perfil.traumas)) agenteAtual.perfil.traumas = [];
        const itemTipo = item.tipo || item.type || currentModalType;
        agenteAtual.perfil.traumas.push({
          id: item.id || Date.now(),
          nome: item.nome,
          type: itemTipo,
          tipo: itemTipo,
          efeito: item.descricao || item.efeito || item.desc || ""
        });
        renderizarTraumas();
        calcularEAtualizarCargaESpeed();
        if (agenteId) {
          updateDoc(doc(db, "agentes", String(agenteId)), sanitizarParaFirestore({
            "perfil.traumas": agenteAtual.perfil.traumas
          })).catch(e => console.error("Erro ao salvar trauma:", e));
        }
      } else if (currentModalType === "arma") {
        if (!agenteAtual.inventario) agenteAtual.inventario = { equipamentos: [], armas: [], carga: 0, peso: "0 kg" };
        if (!Array.isArray(agenteAtual.inventario.armas)) agenteAtual.inventario.armas = [];
        const munMaxNum = typeof item.mun === "number" ? item.mun : (parseInt(item.mun) || 0);
        agenteAtual.inventario.armas.push({
          id: item.id || Date.now(),
          nome: item.nome,
          tipo: item.tipo || item.categoria || "Arma",
          categoria: item.categoria || item.tipo || "Arma",
          peso: typeof item.peso === "number" ? item.peso : (parseFloat(item.peso) || 0),
          qtd: 1,
          mun: munMaxNum,
          munMax: munMaxNum,
          pentes: munMaxNum > 0 ? 1 : 0,
          melhorias: [],
          fa: item.fa || "-",
          dano: item.dano || "-",
          danoTipo: item.danoTipo || "-",
          alc: item.alc || "-",
          atq: item.atq || "1"
        });
        renderizarArmas();
        calcularEAtualizarCargaESpeed();
        if (agenteId) salvarArmasNuvem();
      } else if (currentModalType === "equipamento") {
        if (!agenteAtual.inventario) agenteAtual.inventario = { equipamentos: [], armas: [], carga: 0, peso: "0 kg" };
        if (!Array.isArray(agenteAtual.inventario.equipamentos)) agenteAtual.inventario.equipamentos = [];
        const eqObj = {
          id: item.id || Date.now(),
          nome: item.nome,
          tipo: item.category || item.tipo || item.cat || "Equipamento",
          categoria: item.category || item.tipo || item.cat || "Equipamento",
          preco: item.preco != null ? (Number(item.preco) || 0) : 0,
          peso: typeof item.peso === "number" ? item.peso : (parseFloat(item.peso) || 0),
          qtd: 1,
          desc: item.desc || item.descricao || item.efeito || ""
        };
        if (item.rd != null && item.rd !== "" && Number(item.rd) > 0) {
          eqObj.rd = Number(item.rd);
        }
        if (item.dano) {
          eqObj.dano = String(item.dano);
        }
        agenteAtual.inventario.equipamentos.push(eqObj);
        renderizarEquipamentos();
        atualizarCalculosAutomaticos(true);
        if (agenteId) salvarEquipamentosNuvem();
      } else if (currentModalType === "moradia") {
        if (!agenteAtual.recursos) agenteAtual.recursos = { bens_materiais: [] };
        if (!Array.isArray(agenteAtual.recursos.bens_materiais)) agenteAtual.recursos.bens_materiais = [];
        agenteAtual.recursos.bens_materiais.push({
          id: item.id || Date.now(),
          nome: item.nome,
          tipo: "moradia",
          preco: Number(item.preco) || 0,
          upgrades: []
        });
        renderizarBensMateriais();
        if (agenteId) salvarBensMateriaisNuvem();
      } else if (currentModalType === "veiculo") {
        if (!agenteAtual.recursos) agenteAtual.recursos = { bens_materiais: [] };
        if (!Array.isArray(agenteAtual.recursos.bens_materiais)) agenteAtual.recursos.bens_materiais = [];
        const veicObj = {
          id: item.id || Date.now(),
          nome: item.nome,
          tipo: "veiculo",
          categoria: item.tipo || "Geral",
          preco: Number(item.preco) || 0,
          velocidade: item.velocidade || "N/A"
        };
        if (item.passageiros) veicObj.passageiros = item.passageiros;
        agenteAtual.recursos.bens_materiais.push(veicObj);
        renderizarBensMateriais();
        if (agenteId) salvarBensMateriaisNuvem();
      } else if (currentModalType === "habilidade") {
        if (!agenteAtual.habilidades) agenteAtual.habilidades = { lista: [], rituais: [] };
        if (!Array.isArray(agenteAtual.habilidades.lista)) agenteAtual.habilidades.lista = [];
        if (item.categoria === "Banda") {
          const totalBanda = agenteAtual.habilidades.lista.filter(x => x.categoria === "Banda").length;
          if (totalBanda >= 2) {
            return alert("Limite das Regras: Cada personagem pode ter no máximo 2 Habilidades de Banda.");
          }
        }
        agenteAtual.habilidades.lista.push({
          id: item.id || Date.now(),
          nome: item.nome,
          tipo: "habilidade",
          categoria: item.categoria || "Geral",
          custo: item.custo || "-",
          descricao: item.descricao || "",
          requisito: item.requisito || "-",
          atributoAlvo: item.atributoAlvo || ""
        });
        renderizarHabilidadesPoderes();
        atualizarCalculosAutomaticos(true);
        if (agenteId) {
          updateDoc(doc(db, "agentes", String(agenteId)), sanitizarParaFirestore({
            "habilidades.lista": agenteAtual.habilidades.lista
          })).catch(e => console.error("Erro ao salvar habilidade:", e));
        }
      } else if (currentModalType === "poder") {
        if (!agenteAtual.habilidades) agenteAtual.habilidades = { lista: [], rituais: [] };
        if (!Array.isArray(agenteAtual.habilidades.lista)) agenteAtual.habilidades.lista = [];
        agenteAtual.habilidades.lista.push({
          id: item.id || Date.now(),
          nome: item.nome,
          tipo: "poder",
          vertente: item.vertente || "Uncanny",
          custo: item.custo || "-",
          descricao: item.descricao || "",
          afinidade: item.afinidade || "",
          afinidadeAtiva: false
        });
        renderizarHabilidadesPoderes();
        
        const gcAtual = parseInt(agenteAtual.status?.gc) || 0;
        const ehMinorDivinity = isPoderMinorDivinity(item);
        const novoGC = Math.min(50, gcAtual + (ehMinorDivinity ? 10 : 5));
        if (!agenteAtual.status) agenteAtual.status = { gc: 0 };
        agenteAtual.status.gc = novoGC;
        const gcInput = document.getElementById("status-gc");
        if (gcInput) gcInput.value = novoGC;

        atualizarCalculosAutomaticos(true);

        if (agenteId) {
          updateDoc(doc(db, "agentes", String(agenteId)), sanitizarParaFirestore({
            "habilidades.lista": agenteAtual.habilidades.lista,
            "status.gc": novoGC
          })).catch(e => console.error("Erro ao salvar poder e GC:", e));
        }
      } else if (currentModalType === "ritual") {
        if (!agenteAtual.habilidades) agenteAtual.habilidades = { lista: [], rituais: [] };
        if (!Array.isArray(agenteAtual.habilidades.rituais)) agenteAtual.habilidades.rituais = [];
        agenteAtual.habilidades.rituais.push({
          id: item.id || Date.now(),
          nome: item.nome,
          circulo: item.circulo || "Básico",
          aspecto: item.aspecto || "-",
          custo: item.custo || "-",
          alc: item.alc || "-",
          target: item.target || "-",
          duracao: item.duracao || "-",
          resistencia: item.resistencia || "-",
          condicao: item.condicao || "-",
          desc: item.desc || ""
        });
        renderizarRituais();
        if (agenteId) salvarRituaisNuvem();
      }
    } catch (err) {
      console.error("Erro ao adicionar item:", err);
    } finally {
      const modal = document.getElementById("regras-selecao-modal");
      if (modal) modal.classList.add("hidden");
    }
  }

  window.removerTrauma = (index) => {
    if (isReadOnly) return;
    agenteAtual.perfil.traumas.splice(index, 1);
    renderizarTraumas();
    calcularEAtualizarCargaESpeed();
    if (agenteId) {
      updateDoc(doc(db, "agentes", String(agenteId)), {
        "perfil.traumas": agenteAtual.perfil.traumas
      }).catch(e => console.error("Erro ao salvar traumas:", e));
    }
  };

  // Handlers para Armas
  window.removerArma = (index) => {
    if (isReadOnly || !agenteAtual?.inventario?.armas) return;
    agenteAtual.inventario.armas.splice(index, 1);
    renderizarArmas();
    calcularEAtualizarCargaESpeed();
    salvarArmasNuvem();
  };

  window.editarArma = (index) => {
    abrirEditorArma(index);
  };

  window.alterarQuantidadeArma = (index, value) => {
    if (isReadOnly || !agenteAtual?.inventario?.armas?.[index]) return;
    const val = Math.max(1, parseInt(value) || 1);
    agenteAtual.inventario.armas[index].qtd = val;
    calcularEAtualizarCargaESpeed();
    salvarArmasNuvem();
  };

  window.alterarMunicaoArma = (index, value) => {
    if (isReadOnly || !agenteAtual?.inventario?.armas?.[index]) return;
    const arma = agenteAtual.inventario.armas[index];
    const val = Math.max(0, Math.min(parseInt(value) || 0, arma.munMax || 0));
    arma.mun = val;
    renderizarArmas();
    calcularEAtualizarCargaESpeed();
    salvarArmasNuvem();
  };

  window.alterarPentesArma = (index, value) => {
    if (isReadOnly || !agenteAtual?.inventario?.armas?.[index]) return;
    const arma = agenteAtual.inventario.armas[index];
    const val = Math.max(0, parseInt(value) || 0);
    arma.pentes = val;
    renderizarArmas();
    calcularEAtualizarCargaESpeed();
    salvarArmasNuvem();
  };

  window.adicionarModificacaoArma = (index, melNome) => {
    if (isReadOnly || !agenteAtual?.inventario?.armas?.[index]) return;
    const arma = agenteAtual.inventario.armas[index];
    if (!Array.isArray(arma.melhorias)) arma.melhorias = [];
    if (!arma.melhorias.includes(melNome)) {
      arma.melhorias.push(melNome);
      renderizarArmas();
      calcularEAtualizarCargaESpeed();
      salvarArmasNuvem();
    }
  };

  window.removerModificacaoArma = (index, melNome) => {
    if (isReadOnly || !agenteAtual?.inventario?.armas?.[index]) return;
    const arma = agenteAtual.inventario.armas[index];
    if (!Array.isArray(arma.melhorias)) return;
    arma.melhorias = arma.melhorias.filter(m => m !== melNome);
    renderizarArmas();
    calcularEAtualizarCargaESpeed();
    salvarArmasNuvem();
  };

  function salvarArmasNuvem() {
    atualizarCalculosAutomaticos(true);
    if (!agenteId) return;
    try {
      const payload = sanitizarParaFirestore({
        "inventario.armas": agenteAtual.inventario.armas,
        "inventario.equipamentos": agenteAtual.inventario.equipamentos
      });
      updateDoc(doc(db, "agentes", String(agenteId)), payload).catch(e =>
        console.error("Erro ao salvar armas:", e)
      );
    } catch (e) {
      console.error("Erro ao preparar armas para salvar:", e);
    }
  }

  // Handlers para Equipamentos Gerais
  window.removerEquipamento = (index) => {
    if (isReadOnly || !agenteAtual?.inventario?.equipamentos) return;
    agenteAtual.inventario.equipamentos.splice(index, 1);
    renderizarEquipamentos();
    atualizarCalculosAutomaticos(true);
    salvarEquipamentosNuvem();
  };

  window.editarEquipamento = (index) => {
    abrirEditorEquipamento(index);
  };

  window.alterarQuantidadeEquipamento = (index, value) => {
    if (isReadOnly || !agenteAtual?.inventario?.equipamentos?.[index]) return;
    const val = Math.max(1, parseInt(value) || 1);
    agenteAtual.inventario.equipamentos[index].qtd = val;
    atualizarCalculosAutomaticos(true);
    salvarEquipamentosNuvem();
  };

  function salvarEquipamentosNuvem() {
    atualizarCalculosAutomaticos(true);
    if (!agenteId) return;
    try {
      const payload = sanitizarParaFirestore({
        "inventario.armas": agenteAtual.inventario.armas,
        "inventario.equipamentos": agenteAtual.inventario.equipamentos
      });
      updateDoc(doc(db, "agentes", String(agenteId)), payload).catch(e =>
        console.error("Erro ao salvar equipamentos:", e)
      );
    } catch (e) {
      console.error("Erro ao preparar equipamentos para salvar:", e);
    }
  }

  window.removerBemMaterial = (index) => {
    if (isReadOnly) return;
    agenteAtual.recursos.bens_materiais.splice(index, 1);
    renderizarBensMateriais();
    salvarBensMateriaisNuvem();
  };

  window.editarBemMaterial = (index) => {
    abrirEditorBemMaterial(index);
  };

  window.toggleMoradiaUpgrade = (index, melNome, isChecked) => {
    if (isReadOnly) return;
    const bem = agenteAtual.recursos.bens_materiais[index];
    if (!Array.isArray(bem.upgrades)) bem.upgrades = [];

    if (isChecked) {
      if (!bem.upgrades.includes(melNome)) bem.upgrades.push(melNome);
    } else {
      bem.upgrades = bem.upgrades.filter(u => u !== melNome);
    }

    renderizarBensMateriais();
    salvarBensMateriaisNuvem();
  };

  function salvarBensMateriaisNuvem() {
    if (!agenteId) return;
    try {
      const payload = sanitizarParaFirestore({
        "recursos.bens_materiais": agenteAtual.recursos.bens_materiais
      });
      updateDoc(doc(db, "agentes", String(agenteId)), payload).catch(e =>
        console.error("Erro ao salvar bens materiais:", e)
      );
    } catch (e) {
      console.error("Erro ao preparar bens materiais para salvar:", e);
    }
  }

  window.removerHabilidadePoder = (index) => {
    if (isReadOnly) return;
    const item = agenteAtual.habilidades.lista[index];
    agenteAtual.habilidades.lista.splice(index, 1);
    
    renderizarHabilidadesPoderes();

    if (item.tipo === "poder") {
      const gcAtual = parseInt(agenteAtual.status?.gc) || 0;
      const novoGC = Math.max(0, gcAtual - 5);
      agenteAtual.status.gc = novoGC;
      const gcInput = document.getElementById("status-gc");
      if (gcInput) gcInput.value = novoGC;
      
      atualizarCalculosAutomaticos(true);

      if (agenteId) {
        updateDoc(doc(db, "agentes", String(agenteId)), {
          "habilidades.lista": agenteAtual.habilidades.lista,
          "status.gc": novoGC
        }).catch(e => console.error("Erro ao salvar lista de habilidades e GC:", e));
      }
    } else {
      atualizarCalculosAutomaticos(true);
      if (agenteId) {
        updateDoc(doc(db, "agentes", String(agenteId)), {
          "habilidades.lista": agenteAtual.habilidades.lista
        }).catch(e => console.error("Erro ao salvar lista de habilidades:", e));
      }
    }
  };

  window.alternarAfinidadePoder = (index, ativa) => {
    if (isReadOnly || !agenteAtual?.habilidades?.lista?.[index]) return;
    agenteAtual.habilidades.lista[index].afinidadeAtiva = !!ativa;
    renderizarHabilidadesPoderes();
    atualizarCalculosAutomaticos(true);
    if (agenteId) {
      updateDoc(doc(db, "agentes", String(agenteId)), {
        "habilidades.lista": agenteAtual.habilidades.lista
      }).catch(err => console.error("Erro ao salvar afinidade do poder:", err));
    }
  };

  window.removerRitual = (index) => {
    if (isReadOnly) return;
    agenteAtual.habilidades.rituais.splice(index, 1);
    renderizarRituais();
    salvarRituaisNuvem();
  };

  function salvarRituaisNuvem() {
    if (!agenteId) return;
    updateDoc(doc(db, "agentes", String(agenteId)), {
      "habilidades.rituais": agenteAtual.habilidades.rituais
    }).catch(e => console.error("Erro ao salvar rituais:", e));
  }

  function escapeHtml(str) {
    if (typeof str !== "string") return str == null ? "" : String(str);
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  let editingItemState = null;

  function fecharModalEditor() {
    const modal = document.getElementById("item-editor-modal");
    if (modal) modal.classList.add("hidden");
    editingItemState = null;
  }

  window.editarTrauma = (index) => {
    abrirEditorTrauma(index, null);
  };

  function abrirEditorTrauma(index, defaultTipo = "fobia") {
    if (isReadOnly || !agenteAtual) return;
    const isNew = index === -1;
    const item = !isNew && agenteAtual.perfil?.traumas?.[index]
      ? agenteAtual.perfil.traumas[index]
      : { tipo: defaultTipo || "fobia", nome: "", efeito: "" };

    editingItemState = { category: "trauma", index, isNew };

    const modal = document.getElementById("item-editor-modal");
    const title = document.getElementById("item-editor-title");
    const fields = document.getElementById("item-editor-fields");
    if (!modal || !fields) return;

    const itemTipo = item.tipo || item.type || defaultTipo || "fobia";
    if (title) {
      title.textContent = isNew ? "Adicionar Trauma ou Maldição" : "Editar (Fobia / Mania / Ferimento / Maldição)";
    }

    fields.innerHTML = `
      <div class="item-editor-group">
        <label for="editor-trauma-tipo">Tipo:</label>
        <select id="editor-trauma-tipo">
          <option value="fobia" ${itemTipo === "fobia" ? "selected" : ""}>Fobia</option>
          <option value="mania" ${itemTipo === "mania" ? "selected" : ""}>Mania</option>
          <option value="ferimento" ${itemTipo === "ferimento" ? "selected" : ""}>Ferimento Grave</option>
          <option value="maldicao" ${itemTipo === "maldicao" ? "selected" : ""}>Maldição do Véu</option>
        </select>
      </div>
      <div class="item-editor-group">
        <label for="editor-trauma-nome">Nome / Título:</label>
        <input type="text" id="editor-trauma-nome" value="${escapeHtml(item.nome || "")}" placeholder="Ex: Claustrofobia, Fratura Exposta, Maldição Vampiresca..." required />
      </div>
      <div class="item-editor-group">
        <label for="editor-trauma-efeito">Efeito / Descrição:</label>
        <textarea id="editor-trauma-efeito" rows="5" placeholder="Descreva os efeitos mecânicos ou narrativos..." required>${escapeHtml(item.efeito || item.descricao || "")}</textarea>
      </div>
    `;

    modal.classList.remove("hidden");
  }

  window.editarHabilidadePoder = (index) => {
    abrirEditorHabilidadePoder(index, null);
  };

  function abrirEditorHabilidadePoder(index, defaultTipo = "habilidade") {
    if (isReadOnly || !agenteAtual) return;
    const isNew = index === -1;
    const item = !isNew && agenteAtual.habilidades?.lista?.[index]
      ? agenteAtual.habilidades.lista[index]
      : { tipo: defaultTipo || "habilidade", nome: "", categoria: "Combate", vertente: "Uncanny", custo: "-", requisito: "-", afinidade: "", afinidadeAtiva: false, descricao: "" };

    editingItemState = { category: "habilidade_poder", index, isNew };

    const modal = document.getElementById("item-editor-modal");
    const title = document.getElementById("item-editor-title");
    const fields = document.getElementById("item-editor-fields");
    if (!modal || !fields) return;

    const tipo = item.tipo || defaultTipo || "habilidade";
    const isPoder = tipo === "poder";
    if (title) {
      title.textContent = isNew
        ? (isPoder ? "Adicionar Poder de Incógnita" : "Adicionar Habilidade")
        : (isPoder ? "Editar Poder de Incógnita" : "Editar Habilidade");
    }

    fields.innerHTML = `
      <div class="item-editor-group">
        <label for="editor-hab-tipo">Tipo:</label>
        <select id="editor-hab-tipo">
          <option value="habilidade" ${!isPoder ? "selected" : ""}>Habilidade</option>
          <option value="poder" ${isPoder ? "selected" : ""}>Poder de Incógnita</option>
        </select>
      </div>
      <div class="item-editor-group">
        <label for="editor-hab-nome">Nome:</label>
        <input type="text" id="editor-hab-nome" value="${escapeHtml(item.nome || "")}" placeholder="Nome da Habilidade ou Poder..." required />
      </div>

      <div id="editor-sub-habilidade" style="display: ${isPoder ? "none" : "flex"}; flex-direction: column; gap: 12px;">
        <div class="item-editor-row">
          <div class="item-editor-group">
            <label for="editor-hab-categoria">Categoria:</label>
            <input type="text" id="editor-hab-categoria" list="lista-categorias-hab" value="${escapeHtml(item.categoria || "Combate")}" placeholder="Ex: Combate, Físico, Banda..." />
            <datalist id="lista-categorias-hab">
              <option value="Combate"></option>
              <option value="Físico"></option>
              <option value="Intelectual"></option>
              <option value="Social"></option>
              <option value="Véu"></option>
              <option value="Banda"></option>
            </datalist>
          </div>
          <div class="item-editor-group">
            <label for="editor-hab-custo">Custo:</label>
            <input type="text" id="editor-hab-custo" value="${escapeHtml(item.custo || "-")}" placeholder="Ex: 1 PM, 2 PE, -" />
          </div>
        </div>
        <div class="item-editor-group">
          <label for="editor-hab-requisito">Requisito:</label>
          <input type="text" id="editor-hab-requisito" value="${escapeHtml(item.requisito || "-")}" placeholder="Ex: Luta 50%, Intelectual..." />
        </div>
        <div class="item-editor-group">
          <label for="editor-hab-atributo-alvo">Atributo Alvo (para Vitalidade ou Dedicação):</label>
          <select id="editor-hab-atributo-alvo">
            <option value="" ${!item.atributoAlvo ? "selected" : ""}>-- Padrão / Automático --</option>
            <option value="vigor" ${item.atributoAlvo === "vigor" ? "selected" : ""}>Vigor (Vitalidade: PV)</option>
            <option value="corpo" ${item.atributoAlvo === "corpo" ? "selected" : ""}>Corpo (Vitalidade: PV)</option>
            <option value="inteligencia" ${item.atributoAlvo === "inteligencia" ? "selected" : ""}>Intelecto (Dedicação: PD)</option>
            <option value="sabedoria" ${item.atributoAlvo === "sabedoria" ? "selected" : ""}>Sabedoria (Dedicação: PD)</option>
          </select>
        </div>
      </div>

      <div id="editor-sub-poder" style="display: ${isPoder ? "flex" : "none"}; flex-direction: column; gap: 12px;">
        <div class="item-editor-row">
          <div class="item-editor-group">
            <label for="editor-hab-vertente">Vertente:</label>
            <input type="text" id="editor-hab-vertente" list="lista-vertentes-poder" value="${escapeHtml(item.vertente || "Uncanny")}" placeholder="Ex: Uncanny, Paranoia, Opressão..." />
            <datalist id="lista-vertentes-poder">
              <option value="Uncanny"></option>
              <option value="Paranoia"></option>
              <option value="Angústia"></option>
              <option value="Selvagem"></option>
              <option value="Nesting"></option>
              <option value="Erradicação"></option>
              <option value="Opressão"></option>
              <option value="Áurea"></option>
            </datalist>
          </div>
          <div class="item-editor-group">
            <label for="editor-hab-custo-poder">Custo:</label>
            <input type="text" id="editor-hab-custo-poder" value="${escapeHtml(item.custo || "-")}" placeholder="Ex: 1 PD, 2 PV, -" />
          </div>
        </div>
        <div class="item-editor-group">
          <label for="editor-hab-afinidade">Afinidade:</label>
          <input type="text" id="editor-hab-afinidade" value="${escapeHtml(item.afinidade || "")}" placeholder="Ex: Descrição da versão de afinidade..." />
        </div>
        <div class="item-editor-group" style="display: flex; align-items: center; gap: 8px; margin-top: 4px;">
          <input type="checkbox" id="editor-hab-afinidade-ativa" ${item.afinidadeAtiva ? "checked" : ""} style="width: 14px; height: 14px; min-height: 14px; margin: 0; cursor: pointer; accent-color: #8e24aa;" />
          <label for="editor-hab-afinidade-ativa" style="margin: 0; cursor: pointer; font-size: 13px;">Possui Afinidade com este Poder</label>
        </div>
      </div>

      <div class="item-editor-group">
        <label for="editor-hab-descricao">Descrição / Efeito:</label>
        <textarea id="editor-hab-descricao" rows="5" placeholder="Descrição completa..." required>${escapeHtml(item.descricao || "")}</textarea>
      </div>
    `;

    const tipoSelect = document.getElementById("editor-hab-tipo");
    if (tipoSelect) {
      tipoSelect.onchange = () => {
        const nowPoder = tipoSelect.value === "poder";
        const subHab = document.getElementById("editor-sub-habilidade");
        const subPod = document.getElementById("editor-sub-poder");
        if (subHab) subHab.style.display = nowPoder ? "none" : "flex";
        if (subPod) subPod.style.display = nowPoder ? "flex" : "none";
        if (title) {
          title.textContent = isNew
            ? (nowPoder ? "Adicionar Poder de Incógnita" : "Adicionar Habilidade")
            : (nowPoder ? "Editar Poder de Incógnita" : "Editar Habilidade");
        }
      };
    }

    modal.classList.remove("hidden");
  }

  window.editarRitual = (index) => {
    abrirEditorRitual(index);
  };

  function abrirEditorRitual(index) {
    if (isReadOnly || !agenteAtual) return;
    const isNew = index === -1;
    const item = !isNew && agenteAtual.habilidades?.rituais?.[index]
      ? agenteAtual.habilidades.rituais[index]
      : { nome: "", circulo: "Básico", aspecto: "", custo: "", alc: "", target: "", duracao: "", resistencia: "-", condicao: "-", desc: "" };

    editingItemState = { category: "ritual", index, isNew };

    const modal = document.getElementById("item-editor-modal");
    const title = document.getElementById("item-editor-title");
    const fields = document.getElementById("item-editor-fields");
    if (!modal || !fields) return;

    if (title) {
      title.textContent = isNew ? "Adicionar Ritual Personalizado" : "Editar Ritual";
    }

    fields.innerHTML = `
      <div class="item-editor-group">
        <label for="editor-rit-nome">Nome do Ritual:</label>
        <input type="text" id="editor-rit-nome" value="${escapeHtml(item.nome || "")}" placeholder="Nome do ritual..." required />
      </div>
      <div class="item-editor-row">
        <div class="item-editor-group">
          <label for="editor-rit-circulo">Círculo:</label>
          <input type="text" id="editor-rit-circulo" list="lista-circulos-rit" value="${escapeHtml(item.circulo || "Básico")}" placeholder="Ex: Básico, Soberano, Absoluto..." />
          <datalist id="lista-circulos-rit">
            <option value="Básico"></option>
            <option value="Soberano"></option>
            <option value="Absoluto"></option>
          </datalist>
        </div>
        <div class="item-editor-group">
          <label for="editor-rit-aspecto">Aspecto:</label>
          <input type="text" id="editor-rit-aspecto" list="lista-aspectos-rit" value="${escapeHtml(item.aspecto || "")}" placeholder="Ex: Uncanny, Paranoia, Opressão..." />
          <datalist id="lista-aspectos-rit">
            <option value="UNCANNY"></option>
            <option value="PARANOIA"></option>
            <option value="ANGÚSTIA"></option>
            <option value="SELVAGEM"></option>
            <option value="NESTING"></option>
            <option value="ERRADICAÇÃO"></option>
            <option value="OPRESSÃO"></option>
            <option value="ÁUREA"></option>
            <option value="OPRESSÃO / ERRADICAÇÃO"></option>
            <option value="NESTING / OPRESSÃO"></option>
            <option value="NESTING / UNCANNY"></option>
            <option value="ERRADICAÇÃO / PARANOIA"></option>
            <option value="UNCANNY / SELVAGEM"></option>
            <option value="SELVAGEM / ANGÚSTIA"></option>
            <option value="SELVAGEM / PARANOIA"></option>
            <option value="NESTING / ANGÚSTIA"></option>
            <option value="NESTING / ERRADICAÇÃO"></option>
            <option value="ANGÚSTIA / NESTING"></option>
          </datalist>
        </div>
      </div>
      <div class="item-editor-row">
        <div class="item-editor-group">
          <label for="editor-rit-custo">Custo:</label>
          <input type="text" id="editor-rit-custo" value="${escapeHtml(item.custo || "")}" placeholder="Ex: 1 PD, 2 PV..." />
        </div>
        <div class="item-editor-group">
          <label for="editor-rit-resistencia">Resistência:</label>
          <input type="text" id="editor-rit-resistencia" value="${escapeHtml(item.resistencia || "-")}" placeholder="Ex: Vontade anula, -" />
        </div>
      </div>
      <div class="item-editor-row">
        <div class="item-editor-group">
          <label for="editor-rit-alc">Alcance:</label>
          <input type="text" id="editor-rit-alc" value="${escapeHtml(item.alc || "")}" placeholder="Ex: Curto, Toque, Médio..." />
        </div>
        <div class="item-editor-group">
          <label for="editor-rit-target">Alvo:</label>
          <input type="text" id="editor-rit-target" value="${escapeHtml(item.target || "")}" placeholder="Ex: 1 pessoa, Você..." />
        </div>
      </div>
      <div class="item-editor-row">
        <div class="item-editor-group">
          <label for="editor-rit-duracao">Duração:</label>
          <input type="text" id="editor-rit-duracao" value="${escapeHtml(item.duracao || "")}" placeholder="Ex: Instantâneo, Cena..." />
        </div>
        <div class="item-editor-group">
          <label for="editor-rit-condicao">Condição:</label>
          <input type="text" id="editor-rit-condicao" value="${escapeHtml(item.condicao && item.condicao !== "-" ? item.condicao : "")}" placeholder="Ex: Machucado, Cego, -" />
        </div>
      </div>
      <div class="item-editor-group">
        <label for="editor-rit-desc">Descrição / Efeito:</label>
        <textarea id="editor-rit-desc" rows="6" placeholder="Descrição completa do ritual..." required>${escapeHtml(item.desc || item.descricao || "")}</textarea>
      </div>
    `;

    modal.classList.remove("hidden");
  }

  window.editarArma = (index) => {
    abrirEditorArma(index);
  };

  function abrirEditorArma(index) {
    if (isReadOnly || !agenteAtual) return;
    const isNew = index === -1;
    const item = !isNew && agenteAtual.inventario?.armas?.[index]
      ? agenteAtual.inventario.armas[index]
      : { nome: "", tipo: "Corpo a Corpo - Leve", dano: "1d6 + DB", danoTipo: "C", alc: "CC", atq: "1", munMax: 0, fa: "-", peso: 1.0, pentes: 1 };

    editingItemState = { category: "arma", index, isNew };

    const modal = document.getElementById("item-editor-modal");
    const title = document.getElementById("item-editor-title");
    const fields = document.getElementById("item-editor-fields");
    if (!modal || !fields) return;

    if (title) {
      title.textContent = isNew ? "Adicionar Nova Arma" : "Editar Arma";
    }

    fields.innerHTML = `
      <div class="item-editor-group">
        <label for="editor-arma-nome">Nome da Arma:</label>
        <input type="text" id="editor-arma-nome" value="${escapeHtml(item.nome || "")}" placeholder="Ex: Katana, Glock 17, Rifle de Precisão..." required />
      </div>
      <div class="item-editor-row">
        <div class="item-editor-group">
          <label for="editor-arma-tipo">Tipo / Categoria:</label>
          <select id="editor-arma-tipo">
            <option value="Corpo a Corpo - Leve" ${item.tipo === "Corpo a Corpo - Leve" ? "selected" : ""}>Corpo a Corpo - Leve</option>
            <option value="Corpo a Corpo - Pesada" ${item.tipo === "Corpo a Corpo - Pesada" ? "selected" : ""}>Corpo a Corpo - Pesada</option>
            <option value="Distância - Leve" ${item.tipo === "Distância - Leve" ? "selected" : ""}>Distância - Leve</option>
            <option value="Distância - Pesada" ${item.tipo === "Distância - Pesada" ? "selected" : ""}>Distância - Pesada</option>
            <option value="Arma Amaldiçoada (Véu)" ${item.tipo === "Arma Amaldiçoada (Véu)" ? "selected" : ""}>Arma Amaldiçoada (Véu)</option>
          </select>
        </div>
        <div class="item-editor-group">
          <label for="editor-arma-dano">Dano:</label>
          <input type="text" id="editor-arma-dano" value="${escapeHtml(item.dano || "-")}" placeholder="Ex: 1d8 + DB, 2d6..." />
        </div>
      </div>
      <div class="item-editor-row">
        <div class="item-editor-group">
          <label for="editor-arma-danotipo">Tipo de Dano:</label>
          <input type="text" id="editor-arma-danotipo" value="${escapeHtml(item.danoTipo || "-")}" placeholder="Ex: C, P, I, B, Fogo..." />
        </div>
        <div class="item-editor-group">
          <label for="editor-arma-alc">Alcance:</label>
          <input type="text" id="editor-arma-alc" value="${escapeHtml(item.alc || "CC")}" placeholder="Ex: CC, Curto, Médio..." />
        </div>
      </div>
      <div class="item-editor-row">
        <div class="item-editor-group">
          <label for="editor-arma-atq">Ataques por Turno:</label>
          <input type="text" id="editor-arma-atq" value="${escapeHtml(String(item.atq || "1"))}" placeholder="Ex: 1, 2, 1/2, x" />
        </div>
        <div class="item-editor-group">
          <label for="editor-arma-mun">Capacidade de Munição:</label>
          <input type="number" id="editor-arma-mun" value="${item.munMax || 0}" min="0" />
        </div>
      </div>
      <div class="item-editor-row">
        <div class="item-editor-group">
          <label for="editor-arma-pentes">Pentes Extras:</label>
          <input type="number" id="editor-arma-pentes" value="${item.pentes !== undefined ? item.pentes : 1}" min="0" />
        </div>
        <div class="item-editor-group">
          <label for="editor-arma-fa">Falha (Fa.):</label>
          <input type="text" id="editor-arma-fa" value="${escapeHtml(String(item.fa || "-"))}" placeholder="Ex: 20, 19, -" />
        </div>
      </div>
      <div class="item-editor-group">
        <label for="editor-arma-peso">Peso (kg):</label>
        <input type="number" step="0.1" id="editor-arma-peso" value="${item.peso || 0}" min="0" />
      </div>
    `;

    modal.classList.remove("hidden");
  }

  function abrirEditorEquipamento(index) {
    if (isReadOnly || !agenteAtual) return;
    const isNew = index === -1;
    const item = !isNew && agenteAtual.inventario?.equipamentos?.[index]
      ? agenteAtual.inventario.equipamentos[index]
      : { nome: "", categoria: "Equipamento Geral", peso: 0.5, desc: "" };

    editingItemState = { category: "equipamento", index, isNew };

    const modal = document.getElementById("item-editor-modal");
    const title = document.getElementById("item-editor-title");
    const fields = document.getElementById("item-editor-fields");
    if (!modal || !fields) return;

    if (title) {
      title.textContent = isNew ? "Adicionar Novo Equipamento" : "Editar Equipamento";
    }

    fields.innerHTML = `
      <div class="item-editor-group">
        <label for="editor-eq-nome">Nome do Equipamento:</label>
        <input type="text" id="editor-eq-nome" value="${escapeHtml(item.nome || "")}" placeholder="Ex: Lanterna tática, Colete Leve, Gazua..." required />
      </div>
      <div class="item-editor-row">
        <div class="item-editor-group">
          <label for="editor-eq-categoria">Categoria:</label>
          <select id="editor-eq-categoria">
            <option value="Equipamento Geral" ${item.categoria === "Equipamento Geral" ? "selected" : ""}>Equipamento Geral</option>
            <option value="Explosivo" ${item.categoria === "Explosivo" ? "selected" : ""}>Explosivo</option>
            <option value="Vestimenta" ${item.categoria === "Vestimenta" ? "selected" : ""}>Vestimenta e Proteção</option>
            <option value="Equipamento do Véu" ${item.categoria === "Equipamento do Véu" ? "selected" : ""}>Equipamento do Véu</option>
            <option value="Outro" ${item.categoria === "Outro" ? "selected" : ""}>Outro</option>
          </select>
        </div>
        <div class="item-editor-group">
          <label for="editor-eq-preco">Preço (€):</label>
          <input type="number" step="1" id="editor-eq-preco" value="${item.preco != null ? item.preco : 0}" min="0" />
        </div>
        <div class="item-editor-group">
          <label for="editor-eq-peso">Peso (kg):</label>
          <input type="number" step="0.1" id="editor-eq-peso" value="${item.peso || 0}" min="0" />
        </div>
        <div class="item-editor-group">
          <label for="editor-eq-rd">RD (Proteção):</label>
          <input type="number" step="1" id="editor-eq-rd" value="${item.rd || 0}" min="0" />
        </div>
      </div>
      <div class="item-editor-group">
        <label for="editor-eq-desc">Descrição / Efeito:</label>
        <textarea id="editor-eq-desc" rows="4" placeholder="Descrição ou efeito do equipamento...">${escapeHtml(item.desc || item.descricao || "")}</textarea>
      </div>
    `;

    modal.classList.remove("hidden");
  }

  function abrirEditorBemMaterial(index, defaultTipo = "moradia") {
    const isNew = index < 0;
    const item = !isNew && agenteAtual?.recursos?.bens_materiais?.[index]
      ? agenteAtual.recursos.bens_materiais[index]
      : { nome: "", tipo: defaultTipo, preco: 0, velocidade: defaultTipo === "veiculo" ? "120 km/h" : "" };

    editingItemState = { category: "bem_material", index, isNew };

    const modal = document.getElementById("item-editor-modal");
    const title = document.getElementById("item-editor-title");
    const fields = document.getElementById("item-editor-fields");
    if (!modal || !fields) return;

    if (title) {
      title.textContent = isNew
        ? (item.tipo === "veiculo" ? "Adicionar Veículo Próprio" : "Adicionar Moradia Própria")
        : (item.tipo === "veiculo" ? "Editar Veículo" : "Editar Moradia / Bem Material");
    }

    const currentTipo = item.tipo || defaultTipo || "moradia";

    fields.innerHTML = `
      <div class="item-editor-group">
        <label for="editor-bem-nome">Nome do Bem Material:</label>
        <input type="text" id="editor-bem-nome" value="${escapeHtml(item.nome || "")}" placeholder="Ex: Apartamento em Lisboa, Moto Esportiva..." required />
      </div>
      <div class="item-editor-row">
        <div class="item-editor-group">
          <label for="editor-bem-tipo">Tipo:</label>
          <select id="editor-bem-tipo">
            <option value="moradia" ${currentTipo === "moradia" ? "selected" : ""}>Moradia</option>
            <option value="veiculo" ${currentTipo === "veiculo" ? "selected" : ""}>Veículo</option>
            <option value="outro" ${currentTipo === "outro" ? "selected" : ""}>Outro</option>
          </select>
        </div>
        <div class="item-editor-group">
          <label for="editor-bem-preco">Preço (€):</label>
          <input type="number" step="100" id="editor-bem-preco" value="${item.preco != null ? item.preco : 0}" min="0" />
        </div>
        <div class="item-editor-group" id="editor-bem-vel-group" style="${currentTipo === 'veiculo' ? '' : 'display: none;'}">
          <label for="editor-bem-velocidade">Velocidade:</label>
          <input type="text" id="editor-bem-velocidade" value="${escapeHtml(item.velocidade || '')}" placeholder="Ex: 140 km/h" />
        </div>
      </div>
    `;

    const tipoSelect = document.getElementById("editor-bem-tipo");
    const velGroup = document.getElementById("editor-bem-vel-group");
    if (tipoSelect && velGroup) {
      tipoSelect.onchange = () => {
        velGroup.style.display = tipoSelect.value === "veiculo" ? "block" : "none";
      };
    }

    modal.classList.remove("hidden");
  }

  const setupItemEditor = () => {
    const modal = document.getElementById("item-editor-modal");
    const closeBtn = document.getElementById("item-editor-close");
    const cancelBtn = document.getElementById("item-editor-cancel");
    const form = document.getElementById("item-editor-form");

    if (closeBtn) closeBtn.onclick = fecharModalEditor;
    if (cancelBtn) cancelBtn.onclick = fecharModalEditor;
    if (modal) {
      modal.onclick = (e) => {
        if (e.target === modal) fecharModalEditor();
      };
    }

    if (form) {
      form.onsubmit = (e) => {
        e.preventDefault();
        if (isReadOnly || !agenteAtual || !editingItemState) return;

        const { category, index, isNew } = editingItemState;

        if (category === "trauma") {
          const tipo = document.getElementById("editor-trauma-tipo").value;
          const nome = document.getElementById("editor-trauma-nome").value.trim();
          const efeito = document.getElementById("editor-trauma-efeito").value.trim();
          if (!nome) return alert("Por favor, preencha o nome do trauma.");

          if (!Array.isArray(agenteAtual.perfil.traumas)) agenteAtual.perfil.traumas = [];
          const traumaObj = {
            id: isNew ? Date.now() : (agenteAtual.perfil.traumas[index]?.id || Date.now()),
            nome,
            tipo,
            type: tipo,
            efeito
          };

          if (isNew) {
            agenteAtual.perfil.traumas.push(traumaObj);
          } else {
            agenteAtual.perfil.traumas[index] = traumaObj;
          }

          renderizarTraumas();
          calcularEAtualizarCargaESpeed();
          if (agenteId) {
            updateDoc(doc(db, "agentes", String(agenteId)), {
              "perfil.traumas": agenteAtual.perfil.traumas
            }).catch(err => console.error("Erro ao salvar trauma:", err));
          }

        } else if (category === "habilidade_poder") {
          const tipo = document.getElementById("editor-hab-tipo").value;
          const nome = document.getElementById("editor-hab-nome").value.trim();
          const descricao = document.getElementById("editor-hab-descricao").value.trim();
          if (!nome) return alert("Por favor, preencha o nome.");

          if (!Array.isArray(agenteAtual.habilidades.lista)) agenteAtual.habilidades.lista = [];

          if (tipo === "habilidade") {
            const categoria = document.getElementById("editor-hab-categoria").value.trim() || "Combate";
            const custo = document.getElementById("editor-hab-custo").value.trim() || "-";
            const requisito = document.getElementById("editor-hab-requisito").value.trim() || "-";
            const atributoAlvo = document.getElementById("editor-hab-atributo-alvo")?.value || "";

            if (categoria === "Banda") {
              const totalBanda = agenteAtual.habilidades.lista.filter((x, i) => x.categoria === "Banda" && (!isNew ? i !== index : true)).length;
              if (totalBanda >= 2) {
                return alert("Limite das Regras: Cada personagem pode ter no máximo 2 Habilidades de Banda.");
              }
            }

            const habObj = {
              id: isNew ? Date.now() : (agenteAtual.habilidades.lista[index]?.id || Date.now()),
              nome,
              tipo: "habilidade",
              categoria,
              custo,
              descricao,
              requisito,
              atributoAlvo
            };

            if (isNew) {
              agenteAtual.habilidades.lista.push(habObj);
            } else {
              agenteAtual.habilidades.lista[index] = habObj;
            }
          } else {
            const vertente = document.getElementById("editor-hab-vertente").value.trim() || "Uncanny";
            const custo = document.getElementById("editor-hab-custo-poder").value.trim() || "-";
            const afinidade = document.getElementById("editor-hab-afinidade").value.trim() || "";
            const afinidadeAtiva = document.getElementById("editor-hab-afinidade-ativa")?.checked || false;

            const poderObj = {
              id: isNew ? Date.now() : (agenteAtual.habilidades.lista[index]?.id || Date.now()),
              nome,
              tipo: "poder",
              vertente,
              custo,
              descricao,
              afinidade,
              afinidadeAtiva
            };

            if (isNew) {
              agenteAtual.habilidades.lista.push(poderObj);
            } else {
              agenteAtual.habilidades.lista[index] = poderObj;
            }
          }

          renderizarHabilidadesPoderes();

          if (tipo === "poder" && isNew) {
            const gcAtual = parseInt(agenteAtual.status?.gc) || 0;
            const ehMinorDivinity = isPoderMinorDivinity({ nome });
            const novoGC = Math.min(50, gcAtual + (ehMinorDivinity ? 10 : 5));
            if (!agenteAtual.status) agenteAtual.status = { gc: 0 };
            agenteAtual.status.gc = novoGC;
            const gcInput = document.getElementById("status-gc");
            if (gcInput) gcInput.value = novoGC;

            atualizarCalculosAutomaticos(true);

            updateDoc(doc(db, "agentes", String(agenteId)), {
              "habilidades.lista": agenteAtual.habilidades.lista,
              "status.gc": novoGC
            }).catch(err => console.error("Erro ao salvar habilidades e GC:", err));
          } else {
            atualizarCalculosAutomaticos(true);

            updateDoc(doc(db, "agentes", String(agenteId)), {
              "habilidades.lista": agenteAtual.habilidades.lista
            }).catch(err => console.error("Erro ao salvar habilidades:", err));
          }

        } else if (category === "ritual") {
          const nome = document.getElementById("editor-rit-nome").value.trim();
          const circulo = document.getElementById("editor-rit-circulo").value.trim() || "Básico";
          const aspecto = document.getElementById("editor-rit-aspecto").value.trim() || "-";
          const custo = document.getElementById("editor-rit-custo").value.trim() || "-";
          const alc = document.getElementById("editor-rit-alc").value.trim() || "-";
          const target = document.getElementById("editor-rit-target").value.trim() || "-";
          const duracao = document.getElementById("editor-rit-duracao").value.trim() || "-";
          const resistencia = document.getElementById("editor-rit-resistencia").value.trim() || "-";
          const condicao = document.getElementById("editor-rit-condicao")?.value.trim() || "-";
          const desc = document.getElementById("editor-rit-desc").value.trim();
          if (!nome) return alert("Por favor, preencha o nome do ritual.");

          if (!Array.isArray(agenteAtual.habilidades.rituais)) agenteAtual.habilidades.rituais = [];

          const ritObj = {
            id: isNew ? Date.now() : (agenteAtual.habilidades.rituais[index]?.id || Date.now()),
            nome,
            circulo,
            aspecto,
            custo,
            alc,
            target,
            duracao,
            resistencia,
            condicao,
            desc
          };

          if (isNew) {
            agenteAtual.habilidades.rituais.push(ritObj);
          } else {
            agenteAtual.habilidades.rituais[index] = ritObj;
          }

          renderizarRituais();
          salvarRituaisNuvem();
        } else if (category === "arma") {
          const nome = document.getElementById("editor-arma-nome").value.trim();
          if (!nome) return alert("Por favor, preencha o nome da arma.");
          const tipo = document.getElementById("editor-arma-tipo").value;
          const dano = document.getElementById("editor-arma-dano").value.trim() || "-";
          const danoTipo = document.getElementById("editor-arma-danotipo").value.trim() || "-";
          const alc = document.getElementById("editor-arma-alc").value.trim() || "CC";
          const atq = document.getElementById("editor-arma-atq").value.trim() || "1";
          const munMax = parseInt(document.getElementById("editor-arma-mun").value) || 0;
          const fa = document.getElementById("editor-arma-fa").value.trim() || "-";
          const peso = parseFloat(document.getElementById("editor-arma-peso").value) || 0;
          const pentes = Math.max(0, parseInt(document.getElementById("editor-arma-pentes")?.value) || (munMax > 0 ? 1 : 0));

          if (!agenteAtual.inventario) agenteAtual.inventario = { equipamentos: [], armas: [], carga: 0, peso: "0 kg" };
          if (!Array.isArray(agenteAtual.inventario.armas)) agenteAtual.inventario.armas = [];
          const existing = !isNew ? agenteAtual.inventario.armas[index] : null;
          const armaObj = {
            id: isNew ? Date.now() : (existing?.id || Date.now()),
            nome,
            tipo,
            categoria: tipo,
            dano,
            danoTipo,
            alc,
            atq,
            mun: isNew ? munMax : (existing?.mun !== undefined ? existing.mun : munMax),
            munMax,
            pentes,
            fa,
            peso,
            qtd: existing?.qtd || 1,
            melhorias: existing?.melhorias || []
          };

          if (isNew) {
            agenteAtual.inventario.armas.push(armaObj);
          } else {
            agenteAtual.inventario.armas[index] = armaObj;
          }

          renderizarArmas();
          calcularEAtualizarCargaESpeed();
          salvarArmasNuvem();
        } else if (category === "equipamento") {
          const nome = document.getElementById("editor-eq-nome").value.trim();
          if (!nome) return alert("Por favor, preencha o nome do equipamento.");
          const categoria = document.getElementById("editor-eq-categoria").value;
          const preco = parseFloat(document.getElementById("editor-eq-preco")?.value) || 0;
          const peso = parseFloat(document.getElementById("editor-eq-peso").value) || 0;
          const rd = parseInt(document.getElementById("editor-eq-rd")?.value) || 0;
          const desc = document.getElementById("editor-eq-desc").value.trim();

          if (!agenteAtual.inventario) agenteAtual.inventario = { equipamentos: [], armas: [], carga: 0, peso: "0 kg" };
          if (!Array.isArray(agenteAtual.inventario.equipamentos)) agenteAtual.inventario.equipamentos = [];
          const existing = !isNew ? agenteAtual.inventario.equipamentos[index] : null;
          const eqObj = {
            id: isNew ? Date.now() : (existing?.id || Date.now()),
            nome,
            tipo: categoria,
            categoria,
            preco,
            peso,
            qtd: existing?.qtd || 1,
            desc
          };
          if (rd > 0) eqObj.rd = rd;
          if (existing?.dano) eqObj.dano = existing.dano;

          if (isNew) {
            agenteAtual.inventario.equipamentos.push(eqObj);
          } else {
            agenteAtual.inventario.equipamentos[index] = eqObj;
          }

          renderizarEquipamentos();
          atualizarCalculosAutomaticos(true);
          salvarEquipamentosNuvem();
        } else if (category === "bem_material") {
          const nome = document.getElementById("editor-bem-nome").value.trim();
          if (!nome) return alert("Por favor, preencha o nome do bem material.");
          const tipo = document.getElementById("editor-bem-tipo").value;
          const preco = parseFloat(document.getElementById("editor-bem-preco")?.value) || 0;
          const velocidade = tipo === "veiculo" ? (document.getElementById("editor-bem-velocidade")?.value.trim() || "N/A") : null;

          if (!agenteAtual.recursos) agenteAtual.recursos = { bens_materiais: [] };
          if (!Array.isArray(agenteAtual.recursos.bens_materiais)) agenteAtual.recursos.bens_materiais = [];
          const existing = !isNew ? agenteAtual.recursos.bens_materiais[index] : null;
          const bemObj = {
            id: isNew ? Date.now() : (existing?.id || Date.now()),
            nome,
            tipo,
            preco,
            upgrades: existing?.upgrades || []
          };
          if (velocidade) bemObj.velocidade = velocidade;
          else if (existing?.velocidade) bemObj.velocidade = existing.velocidade;
          if (existing?.passageiros) bemObj.passageiros = existing.passageiros;

          if (isNew) {
            agenteAtual.recursos.bens_materiais.push(bemObj);
          } else {
            agenteAtual.recursos.bens_materiais[index] = bemObj;
          }

          renderizarBensMateriais();
          salvarBensMateriaisNuvem();
        }

        fecharModalEditor();
      };
    }
  };

  const setupInteractiveButtons = () => {
    setupItemEditor();
    const addFobia = document.getElementById("btn-add-fobia");
    const addMania = document.getElementById("btn-add-mania");
    const addFerimento = document.getElementById("btn-add-ferimento");
    const addMaldicao = document.getElementById("btn-add-maldicao");
    
    const addHabilidade = document.getElementById("btn-add-habilidade");
    const addPoder = document.getElementById("btn-add-poder");
    
    const addRitual = document.getElementById("btn-add-ritual");

    const addArma = document.getElementById("btn-add-arma");
    const addEquipamento = document.getElementById("btn-add-equipamento");
    const addMoradia = document.getElementById("btn-add-moradia");
    const addVeiculo = document.getElementById("btn-add-veiculo");

    if (addFobia) addFobia.onclick = () => abrirModalSelecao("fobia");
    if (addMania) addMania.onclick = () => abrirModalSelecao("mania");
    if (addFerimento) addFerimento.onclick = () => abrirModalSelecao("ferimento");
    if (addMaldicao) addMaldicao.onclick = () => abrirModalSelecao("maldicao");
    
    if (addHabilidade) addHabilidade.onclick = () => abrirModalSelecao("habilidade");
    if (addPoder) addPoder.onclick = () => abrirModalSelecao("poder");
    
    if (addRitual) addRitual.onclick = () => abrirModalSelecao("ritual");

    if (addArma) addArma.onclick = () => abrirModalSelecao("arma");
    if (addEquipamento) addEquipamento.onclick = () => abrirModalSelecao("equipamento");
    if (addMoradia) addMoradia.onclick = () => abrirModalSelecao("moradia");
    if (addVeiculo) addVeiculo.onclick = () => abrirModalSelecao("veiculo");

    // Lógica para fechar o modal de seleção de regras
    const modalSelecao = document.getElementById("regras-selecao-modal");
    const closeSelecao = document.getElementById("modal-selecao-close");
    if (closeSelecao && modalSelecao) {
      closeSelecao.onclick = () => {
        modalSelecao.classList.add("hidden");
      };
      modalSelecao.onclick = (e) => {
        if (e.target === modalSelecao) {
          modalSelecao.classList.add("hidden");
        }
      };
    }

    // Lógica para busca e filtragem em tempo real no modal
    const searchInput = document.getElementById("modal-selecao-search");
    const filterSelect = document.getElementById("modal-selecao-filter");
    if (searchInput) {
      searchInput.oninput = () => filtrarItensModal();
    }
    if (filterSelect) {
      filterSelect.onchange = () => filtrarItensModal();
    }

    setupModalTextoAntigo();
  };

  window.abrirModalTextoAntigo = (secao = "habilidades") => {
    const modal = document.getElementById("modal-texto-antigo");
    if (!modal) return;

    const tabBtns = modal.querySelectorAll(".tab-btn-texto-antigo");
    tabBtns.forEach(btn => {
      btn.classList.toggle("active", btn.getAttribute("data-tab") === secao);
    });

    carregarTextoAntigoSecao(secao);
    modal.classList.remove("hidden");
  };

  function carregarTextoAntigoSecao(secao) {
    const textarea = document.getElementById("modal-texto-antigo-conteudo");
    if (!textarea) return;

    let texto = "";
    if (secao === "habilidades") {
      texto = agenteAtual?.habilidades?.texto_antigo || "";
      if (!texto && Array.isArray(agenteAtual?.habilidades?.lista)) {
        texto = agenteAtual.habilidades.lista.map(h => {
          let bloco = (h.nome || "");
          if (h.custo && h.custo !== "-") bloco += ` (${h.custo})`;
          if (h.descricao) bloco += `\n${h.descricao}`;
          return bloco;
        }).join("\n\n----------------------------------\n\n");
      }
    } else if (secao === "equipamentos") {
      texto = agenteAtual?.inventario?.texto_antigo || "";
      if (!texto && (Array.isArray(agenteAtual?.inventario?.equipamentos) || Array.isArray(agenteAtual?.inventario?.armas))) {
        const armas = (agenteAtual?.inventario?.armas || []).map(a => `${a.nome || "Arma"} (Dano: ${a.dano || "-"}, Peso: ${a.peso || 0}kg)`);
        const eqs = (agenteAtual?.inventario?.equipamentos || []).map(e => `${e.nome || "Item"} (Peso: ${e.peso || 0}kg, Qtd: ${e.qtd || 1})`);
        texto = [...armas, ...eqs].join("\n");
      }
    } else if (secao === "traumas") {
      texto = agenteAtual?.perfil?.traumas_antigo || "";
      if (!texto && Array.isArray(agenteAtual?.perfil?.traumas)) {
        texto = agenteAtual.perfil.traumas.map(t => `${t.tipo ? `[${t.tipo.toUpperCase()}] ` : ""}${t.nome || ""}${t.efeito ? `: ${t.efeito}` : ""}`).join("\n");
      }
    } else if (secao === "rituais") {
      texto = agenteAtual?.habilidades?.rituais_antigo || "";
      if (!texto && Array.isArray(agenteAtual?.habilidades?.rituais)) {
        texto = agenteAtual.habilidades.rituais.map(r => `${r.nome || ""} (${r.circulo || ""})\n${r.desc || ""}`).join("\n\n----------------------------------\n\n");
      }
    } else if (secao === "bens") {
      texto = agenteAtual?.recursos?.bens_antigo || "";
      if (!texto && Array.isArray(agenteAtual?.recursos?.bens_materiais)) {
        texto = agenteAtual.recursos.bens_materiais.map(b => `${b.nome || "Bem"} (${b.tipo || "moradia"})`).join("\n");
      }
    }

    textarea.value = texto.trim() || "Nenhuma anotação antiga encontrada para esta seção.";
  }

  const setupModalTextoAntigo = () => {
    const modal = document.getElementById("modal-texto-antigo");
    const closeBtn = document.getElementById("modal-texto-antigo-close");
    const fecharBtn = document.getElementById("modal-texto-antigo-fechar");
    const copiarBtn = document.getElementById("modal-texto-antigo-copiar");
    const tabBtns = modal ? modal.querySelectorAll(".tab-btn-texto-antigo") : [];

    const fechar = () => {
      if (modal) modal.classList.add("hidden");
    };

    if (closeBtn) closeBtn.onclick = fechar;
    if (fecharBtn) fecharBtn.onclick = fechar;
    if (modal) {
      modal.onclick = (e) => {
        if (e.target === modal) fechar();
      };
    }

    tabBtns.forEach(btn => {
      btn.onclick = () => {
        tabBtns.forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        carregarTextoAntigoSecao(btn.getAttribute("data-tab"));
      };
    });

    if (copiarBtn) {
      copiarBtn.onclick = () => {
        const textarea = document.getElementById("modal-texto-antigo-conteudo");
        if (!textarea || !textarea.value) return;
        navigator.clipboard.writeText(textarea.value).then(() => {
          const originalText = copiarBtn.textContent;
          copiarBtn.textContent = "Copiado!";
          setTimeout(() => {
            copiarBtn.textContent = originalText;
          }, 1500);
        }).catch(() => {
          textarea.select();
          document.execCommand("copy");
        });
      };
    }
  };

  setupInteractiveButtons();
  renderizarTudoInterativo();

  // Lógica de Modo Escuro (Desktop + HUD Mobile)
  const btnDarkMode = document.getElementById("btn-dark-mode");
  const hudBtnTheme = document.getElementById("hud-btn-theme");
  const metaThemeColor = document.querySelector('meta[name="theme-color"]');

  function aplicarTema(tema) {
    if (tema === "dark") {
      document.body.classList.add("dark-theme");
      if (btnDarkMode) btnDarkMode.innerHTML = "☀️";
      if (hudBtnTheme) hudBtnTheme.textContent = "☀️";
      if (metaThemeColor) metaThemeColor.setAttribute("content", "#0d0f12");
    } else {
      document.body.classList.remove("dark-theme");
      if (btnDarkMode) btnDarkMode.innerHTML = "🌙";
      if (hudBtnTheme) hudBtnTheme.textContent = "🌙";
      if (metaThemeColor) metaThemeColor.setAttribute("content", "#f4f3ef");
    }
  }

  function alternarTema() {
    const eEscuro = document.body.classList.contains("dark-theme");
    aplicarTema(eEscuro ? "light" : "dark");
  }

  // Verificar preferência do sistema
  const prefEscuro = window.matchMedia("(prefers-color-scheme: dark)").matches;
  aplicarTema(prefEscuro ? "dark" : "light");

  if (btnDarkMode) btnDarkMode.addEventListener("click", alternarTema);
  if (hudBtnTheme) hudBtnTheme.addEventListener("click", alternarTema);

  // ==========================================
  // INTERFACE APP MOBILE (HUD, ABAS E FILTRO DE PERÍCIAS)
  // ==========================================
  function atualizarHudMobile() {
    const hudName = document.getElementById("hud-agent-name");
    const hudSub = document.getElementById("hud-agent-sub");
    const hudPvText = document.getElementById("hud-pv-text");
    const hudPdText = document.getElementById("hud-pd-text");
    const hudGcText = document.getElementById("hud-gc-text");
    const hudPvBar = document.getElementById("hud-pv-bar");
    const hudPdBar = document.getElementById("hud-pd-bar");

    if (!hudName) return;

    const nome = (document.getElementById("identidade-nome")?.value || "").trim();
    const codinome = (document.getElementById("identidade-codinome")?.value || "").trim();
    const ocupacao = (document.getElementById("identidade-ocupacao")?.value || "").trim();

    hudName.textContent = nome || "Agente sem nome";
    const subPartes = [codinome, ocupacao].filter(Boolean);
    hudSub.textContent = subPartes.length ? subPartes.join(" • ") : "Protocolo Miragem";

    const pv = parseInt(document.getElementById("status-pv")?.value, 10) || 0;
    const pvMax = parseInt(document.getElementById("status-pv_max")?.value, 10) || 0;
    const pd = parseInt(document.getElementById("status-pd")?.value, 10) || 0;
    const pdMax = parseInt(document.getElementById("status-pd_max")?.value, 10) || 0;
    const gc = parseInt(document.getElementById("status-gc")?.value, 10) || 0;

    if (hudPvText) hudPvText.textContent = `${pv}/${pvMax}`;
    if (hudPdText) hudPdText.textContent = `${pd}/${pdMax}`;
    if (hudGcText) hudGcText.textContent = String(gc);

    if (hudPvBar) {
      const pct = pvMax > 0 ? Math.max(0, Math.min(100, (pv / pvMax) * 100)) : 0;
      hudPvBar.style.width = `${pct}%`;
    }
    if (hudPdBar) {
      const pct = pdMax > 0 ? Math.max(0, Math.min(100, (pd / pdMax) * 100)) : 0;
      hudPdBar.style.width = `${pct}%`;
    }

    document.querySelectorAll(".hud-step-btn").forEach((btn) => {
      btn.disabled = Boolean(isReadOnly);
    });
  }

  function setupMobileAppUI() {
    // 1. Barra de Abas Inferior
    const tabButtons = document.querySelectorAll("#mobile-tabbar .mobile-tab-btn");
    const pages = document.querySelectorAll(".sheet-page[data-mobile-tab]");
    const actionsBar = document.querySelector(".sheet-actions-bar");

    function ativarAbaMobile(tabKey) {
      tabButtons.forEach((btn) => {
        const ativo = btn.dataset.targetTab === tabKey;
        btn.classList.toggle("active", ativo);
        btn.setAttribute("aria-current", ativo ? "page" : "false");
      });
      pages.forEach((page) => {
        page.classList.toggle("mobile-tab-active", page.dataset.mobileTab === tabKey);
      });
      if (actionsBar) {
        actionsBar.classList.toggle("mobile-actions-visible", tabKey === "notas");
      }
      window.scrollTo({ top: 0, behavior: "instant" });
    }

    tabButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        ativarAbaMobile(btn.dataset.targetTab);
      });
    });

    // 2. Botões rápidos de PV / PD no HUD
    document.querySelectorAll(".hud-step-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (isReadOnly) return;
        const stat = btn.dataset.hudStat;
        const delta = parseInt(btn.dataset.delta, 10) || 0;
        const input = document.getElementById(`status-${stat}`);
        if (!input || input.disabled || input.readOnly) return;
        const atual = parseInt(input.value, 10) || 0;
        input.value = String(Math.max(0, atual + delta));
        input.dispatchEvent(new Event("input", { bubbles: true }));
        atualizarHudMobile();
      });
    });

    // Tocar no badge de GC leva para a aba Agente
    const hudGcBadge = document.getElementById("hud-gc-badge");
    if (hudGcBadge) {
      hudGcBadge.addEventListener("click", () => {
        ativarAbaMobile("agente");
        const gcInput = document.getElementById("status-gc");
        if (gcInput) {
          setTimeout(() => gcInput.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
        }
      });
    }

    // 3. Pesquisa e Filtros de Perícias Mobile
    const searchInput = document.getElementById("mobile-skill-search");
    const filterPills = document.querySelectorAll(".mobile-skill-pill");
    const skillsGrid = document.querySelector(".page-two .skills-grid");
    const tabelaSucessos = document.getElementById("sessao-tabela-sucessos");
    const colMap = {
      fisicas: document.getElementById("col-pericias-fisicas"),
      intelectuais: document.getElementById("col-pericias-intelectuais"),
      sociais: document.getElementById("col-pericias-sociais"),
    };
    let filtroAtivo = "all";

    const normalizarTexto = (s) =>
      String(s || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim();

    function aplicarFiltroPericiasMobile() {
      const termo = normalizarTexto(searchInput ? searchInput.value : "");
      const pesquisando = termo.length > 0;

      if (!pesquisando && filtroAtivo === "tabela") {
        if (skillsGrid) skillsGrid.classList.add("mobile-hidden-block");
        if (tabelaSucessos) tabelaSucessos.classList.remove("mobile-hidden-block");
        return;
      }

      if (skillsGrid) skillsGrid.classList.remove("mobile-hidden-block");
      if (tabelaSucessos) {
        tabelaSucessos.classList.toggle(
          "mobile-hidden-block",
          pesquisando || filtroAtivo !== "all",
        );
      }

      Object.entries(colMap).forEach(([key, colEl]) => {
        if (!colEl) return;
        const categoriaPermitida = pesquisando || filtroAtivo === "all" || filtroAtivo === key;
        if (!categoriaPermitida) {
          colEl.classList.add("mobile-hidden-block");
          return;
        }

        let visiveis = 0;
        colEl.querySelectorAll(".linha-pericia").forEach((row) => {
          const texto = normalizarTexto(row.textContent);
          const match = !pesquisando || texto.includes(termo);
          row.classList.toggle("mobile-skill-hidden", !match);
          if (match) visiveis++;
        });
        colEl.classList.toggle("mobile-hidden-block", pesquisando && visiveis === 0);
      });
    }

    filterPills.forEach((pill) => {
      pill.addEventListener("click", () => {
        filtroAtivo = pill.dataset.skillFilter || "all";
        filterPills.forEach((p) => p.classList.toggle("active", p === pill));
        if (searchInput && filtroAtivo === "tabela") {
          searchInput.value = "";
        }
        aplicarFiltroPericiasMobile();
      });
    });

    if (searchInput) {
      searchInput.addEventListener("input", aplicarFiltroPericiasMobile);
    }

    atualizarHudMobile();
  }

  setupMobileAppUI();
  function atualizarCampoDebounced(categoria, chave, valor, imediato = false) {
    if (!agenteId) return;
    pendingUpdates[`${categoria}.${chave}`] = valor;
    clearTimeout(saveTimeoutFicha);
    const delay = imediato ? 100 : 500;
    saveTimeoutFicha = setTimeout(async () => {
      if (!agenteId) return;
      const updates = { ...pendingUpdates };
      pendingUpdates = {}; // limpa para o próximo lote
      try {
        const payload = sanitizarParaFirestore(updates);
        await updateDoc(doc(db, "agentes", String(agenteId)), payload);
      } catch (e) {
        console.error("Erro ao atualizar campo:", e);
        alert(
          "Falha ao salvar: Você não tem permissão para editar esta ficha ou o campo.",
        );
      }
    }, delay);
  }

  async function descarregarPendenciasFicha() {
    if (!agenteId || Object.keys(pendingUpdates).length === 0) return;
    clearTimeout(saveTimeoutFicha);
    const updates = { ...pendingUpdates };
    pendingUpdates = {};
    try {
      const payload = sanitizarParaFirestore(updates);
      await updateDoc(doc(db, "agentes", String(agenteId)), payload);
    } catch (e) {
      console.error("Erro ao descarregar pendências antes de sair:", e);
    }
  }

  window.addEventListener("beforeunload", () => {
    descarregarPendenciasFicha();
  });
  window.addEventListener("pagehide", () => {
    descarregarPendenciasFicha();
  });

  function atualizarIndicadoresPericiaDiv5() {
    const periciaInputs = formFicha.querySelectorAll(".linha-pericia input[type='number']:not(.input-base-fixa)");
    periciaInputs.forEach((input) => {
      const val = parseInt(input.value, 10) || 0;
      const row = input.closest(".linha-pericia");
      const div5Span = row ? row.querySelector(".pericia-div5") : input.nextElementSibling;
      if (div5Span && div5Span.classList.contains("pericia-div5")) {
        div5Span.textContent = `(${Math.floor(val / 5)})`;
      }
    });
  }

  let budgetCardsInitialized = false;
  function setupSkillBudgetNavigation() {
    if (budgetCardsInitialized) return;
    const cards = document.querySelectorAll(".skill-budget-item[data-target]");
    const toggleBtn = document.getElementById("btn-toggle-skill-budget");
    const wrapper = document.getElementById("skills-budget-wrapper");
    if (!cards.length && !toggleBtn) return;
    budgetCardsInitialized = true;

    if (toggleBtn && wrapper) {
      toggleBtn.addEventListener("click", () => {
        const isHidden = wrapper.classList.toggle("hidden");
        const expanded = !isHidden;
        toggleBtn.setAttribute("aria-expanded", String(expanded));
        toggleBtn.textContent = expanded ? "Ocultar pontos iniciais ▴" : "Pontos iniciais (Nível 0) ▾";
        if (expanded) {
          atualizarOrcamentoPericias();
        }
      });
    }

    cards.forEach((card) => {
      card.addEventListener("click", () => {
        const targetId = card.getAttribute("data-target");
        const col = targetId ? document.getElementById(targetId) : null;
        if (!col) return;
        col.scrollIntoView({ behavior: "smooth", block: "nearest" });
        col.classList.add("skill-column-highlight");
        setTimeout(() => col.classList.remove("skill-column-highlight"), 1000);
      });
    });
  }

  function atualizarOrcamentoPericias() {
    if (!document.getElementById("skills-budget-bar")) return;
    setupSkillBudgetNavigation();

    const lerAttr = (chave) => {
      const el = document.getElementById(`atributos-${chave}`);
      if (el) return parseInt(el.value, 10) || 0;
      return parseInt(agenteAtual?.atributos?.[chave], 10) || 0;
    };

    const vig = lerAttr("vigor");
    const agi = lerAttr("agilidade");
    const forca = lerAttr("forca");
    const intel = lerAttr("inteligencia");
    const sab = lerAttr("sabedoria");
    const car = lerAttr("carisma");
    const hum = lerAttr("humanidade");

    const bonusHum = hum * 7.5;
    const totalFisicas = Math.max(0, vig + agi + forca);
    const totalIntelectuais = Math.max(0, intel * 3);
    const totalSociais = Math.max(0, Math.floor(sab + car + bonusHum));

    const calcularColuna = (colId, excluirIds = []) => {
      const col = document.getElementById(colId);
      if (!col) return { gasto: 0, itens: [], acima90: [] };
      let gasto = 0;
      const itens = [];
      const acima90 = [];

      col.querySelectorAll(".linha-pericia").forEach((row) => {
        const actualInput = row.querySelector("input[type='number']:not(.input-base-fixa)");
        if (!actualInput || excluirIds.includes(actualInput.id)) return;
        if (actualInput.value === "" || actualInput.value === null) return;

        const baseInput = row.querySelector(".input-base-fixa");
        const base = baseInput ? (parseInt(baseInput.value, 10) || 0) : 0;
        const atual = parseInt(actualInput.value, 10) || 0;
        const investido = Math.max(0, atual - base);

        const labelEl = row.querySelector(".label-pericia");
        let nome = labelEl ? labelEl.textContent.replace(/\{[^}]*\}/g, "").trim() : actualInput.id;
        const especEl = row.querySelector("select, input[type='text']");
        if (especEl && especEl.value && especEl.value.trim()) {
          nome += ` (${especEl.value.trim()})`;
        }

        if (investido > 0) {
          gasto += investido;
          itens.push(`• ${nome}: +${investido} (Base ${base} → Atual ${atual})`);
        }
        if (atual > 90) {
          acima90.push(`${nome} (${atual}%)`);
        }
      });

      return { gasto, itens, acima90 };
    };

    const atualizarCard = ({ key, titulo, total, formulaDesc, colId, excluirIds = [], notaExtra = "" }) => {
      const card = document.getElementById(`budget-card-${key}`);
      const spentEl = document.getElementById(`budget-spent-${key}`);
      const totalEl = document.getElementById(`budget-total-${key}`);
      const statusEl = document.getElementById(`budget-status-${key}`);
      if (!card || !spentEl || !totalEl || !statusEl) return;

      const { gasto, itens, acima90 } = calcularColuna(colId, excluirIds);
      const restante = total - gasto;

      spentEl.textContent = gasto;
      totalEl.textContent = total;

      let resumoLinha = "";
      if (total === 0 && gasto === 0) {
        statusEl.textContent = "";
        resumoLinha = "• Defina os atributos na Página 1 para calcular o orçamento inicial.";
      } else if (gasto < total) {
        statusEl.textContent = `(${restante} rest.)`;
        resumoLinha = `• Restantes para distribuir (Nível 0): ${restante} pts`;
      } else if (gasto === total) {
        statusEl.textContent = "(✓)";
        resumoLinha = "• Pontos iniciais (Nível 0) 100% distribuídos.";
      } else {
        const excesso = gasto - total;
        statusEl.textContent = `(+${excesso})`;
        resumoLinha = `• Acima do inicial (Nível 0): +${excesso} pts (pode incluir melhorias de nível 1d10/1d4)`;
      }

      const linhas = [
        `Orçamento de Perícias ${titulo}`,
        "──────────────────────────────────────────",
        `• Fórmula: ${formulaDesc}`,
        `• Pontos investidos: ${gasto} / ${total} pts`,
        resumoLinha
      ];

      if (itens.length > 0) {
        linhas.push("──────────────────────────────────────────");
        linhas.push("Investimento por perícia:");
        linhas.push(...itens);
      }
      if (acima90.length > 0) {
        linhas.push("──────────────────────────────────────────");
        linhas.push(`⚠ Acima do limite inicial (90%): ${acima90.join(", ")}`);
      }
      if (notaExtra) {
        linhas.push("──────────────────────────────────────────");
        linhas.push(notaExtra);
      }

      card.title = linhas.join("\n");
    };

    atualizarCard({
      key: "fisicas",
      titulo: "Físicas",
      total: totalFisicas,
      formulaDesc: `Vigor (${vig}) + Agilidade (${agi}) + Força (${forca}) = ${totalFisicas} pts`,
      colId: "col-pericias-fisicas"
    });

    atualizarCard({
      key: "intelectuais",
      titulo: "Intelectuais",
      total: totalIntelectuais,
      formulaDesc: `Inteligência (${intel}) × 3 = ${totalIntelectuais} pts`,
      colId: "col-pericias-intelectuais",
      excluirIds: ["pericias-credito"],
      notaExtra: "Nota: Crédito não consome pontos de perícia."
    });

    const bonusHumStr = Number.isInteger(bonusHum) ? String(bonusHum) : bonusHum.toFixed(1);
    atualizarCard({
      key: "sociais",
      titulo: "Sociais",
      total: totalSociais,
      formulaDesc: `Sabedoria (${sab}) + Carisma (${car}) + (Humanidade ${hum} × 7.5 = ${bonusHumStr}) = ${totalSociais} pts`,
      colId: "col-pericias-sociais"
    });
  }

  function carregarFichaNaTela() {
    if (!agenteId) {
      renderizarTudoInterativo();
      setupInteractiveButtons();
      atualizarIndicadoresPericiaDiv5();
      atualizarCalculosAutomaticos(false);
      atualizarOrcamentoPericias();
      return;
    }

    const docRef = doc(db, "agentes", String(agenteId));

    // O "onSnapshot" mantém a ficha atualizada em tempo real se o mestre alterar algo!
    onSnapshot(docRef, async (docSnap) => {
      if (!docSnap.exists()) {
        window.location.assign("./index.html");
        return;
      }

      const data = docSnap.data();

      // Verificação de Privacidade (Apenas dono ou mestre podem abrir a ficha)
      const isOwner = data.userId === currentUser.uid;
      let isMaster = false;

      if (data.campaignId) {
        try {
          const campSnap = await getDoc(doc(db, "campaigns", data.campaignId));
          if (
            campSnap.exists() &&
            campSnap.data().masterId === currentUser.uid
          ) {
            isMaster = true;
          }
        } catch (e) {
          console.error("Erro ao verificar status de mestre:", e);
        }
      }

      if (!isOwner && !isMaster) {
        alert(
          "Acesso Negado: Esta ficha é privada. Apenas o jogador que a criou ou o Mestre podem acessá-la.",
        );
        window.location.assign("./index.html");
        return;
      }

      agenteAtual = normalizarAgente(data);
      const todosInputs = formFicha.querySelectorAll("input, textarea, select");

      todosInputs.forEach((campo) => {
        if (isReadOnly) {
          campo.disabled = true; // Bloqueia todos os inputs, checkboxes, textareas
        }

        if (campo.type === "file") return;

        // Se o utilizador atual estiver a escrever neste exato campo, não o interrompemos
        if (campo === document.activeElement) return;

        const partes = campo.id.split("-");
        if (partes.length === 2) {
          const categoria = partes[0];
          const chave = partes[1];

          if (agenteAtual[categoria]) {
            if (campo.type === "checkbox") {
              const valorBooleano = !!agenteAtual[categoria][chave];
              if (campo.checked !== valorBooleano) {
                campo.checked = valorBooleano;
              }
            } else if (campo.tagName === "TEXTAREA") {
              const val = agenteAtual[categoria][chave];
              const stringVal = Array.isArray(val)
                ? val.map(item => typeof item === 'object' ? (item.nome || "") : item).filter(Boolean).join(", ")
                : (val || "");
              if (campo.value != stringVal) {
                campo.value = stringVal;
              }
            } else if (
              agenteAtual[categoria][chave] !== undefined &&
              campo.value != agenteAtual[categoria][chave]
            ) {
              campo.value = agenteAtual[categoria][chave];
            }
          }
        }
      });

      atualizarIndicadoresPericiaDiv5();

      // Atualizar a imagem da Marca em tempo real
      if (agenteAtual.habilidades && agenteAtual.habilidades.marca_img) {
        const marcaPreview = document.getElementById("marca-preview");
        const marcaPlaceholder = document.getElementById("marca-placeholder");
        if (
          marcaPreview &&
          marcaPreview.src !== agenteAtual.habilidades.marca_img
        ) {
          marcaPreview.src = agenteAtual.habilidades.marca_img;
          marcaPreview.style.display = "block";
          if (marcaPlaceholder) marcaPlaceholder.style.display = "none";
        }
      }

      // Atualizar a imagem da Foto em tempo real
      if (agenteAtual.perfil && agenteAtual.perfil.foto_img) {
        const fotoPreview = document.getElementById("foto-preview");
        const fotoPlaceholder = document.getElementById("foto-placeholder");
        if (fotoPreview && fotoPreview.src !== agenteAtual.perfil.foto_img) {
          fotoPreview.src = agenteAtual.perfil.foto_img;
          fotoPreview.style.display = "block";
          if (fotoPlaceholder) fotoPlaceholder.style.display = "none";
        }
      }

      if (isReadOnly) {
        // Desativa a capacidade de clicar na área da imagem para fazer upload
        const fotoContainer = document.getElementById("foto-container");
        if (fotoContainer) fotoContainer.onclick = null;
        const marcaContainer = document.getElementById("marca-container");
        if (marcaContainer) marcaContainer.onclick = null;
      }
      renderizarTudoInterativo();
      atualizarCalculosAutomaticos(false);
      atualizarOrcamentoPericias();
      atualizarHudMobile();
    });
    setupInteractiveButtons();
    atualizarIndicadoresPericiaDiv5();
    atualizarOrcamentoPericias();
    atualizarHudMobile();
  }

  formFicha.addEventListener("input", (evento) => {
    if (isReadOnly) return; // Impede gravação se tentar contornar HTML
    if (!agenteAtual) return;

    const elemento = evento.target;

    if (
      elemento.id === "identidade-nome" ||
      elemento.id === "identidade-codinome" ||
      elemento.id === "identidade-ocupacao" ||
      elemento.id === "status-pv" ||
      elemento.id === "status-pv_max" ||
      elemento.id === "status-pd" ||
      elemento.id === "status-pd_max" ||
      elemento.id === "status-gc" ||
      elemento.id.startsWith("atributos-")
    ) {
      setTimeout(atualizarHudMobile, 0);
    }

    if (elemento.closest && elemento.closest(".linha-pericia")) {
      const row = elemento.closest(".linha-pericia");
      const atualInput = row.querySelector("input[type='number']:not(.input-base-fixa)");
      const div5Span = row.querySelector(".pericia-div5");
      if (atualInput && div5Span) {
        const val = parseInt(atualInput.value, 10) || 0;
        div5Span.textContent = `(${Math.floor(val / 5)})`;
      }
      atualizarOrcamentoPericias();
    }

    // Impede de tentar salvar o caminho invisível da imagem. A foto já tem um script de save próprio
    if (elemento.type === "file") return;

    const partes = elemento.id.split("-");

    if (partes.length === 2) {
      const categoria = partes[0];
      const chave = partes[1];

      // Proteção: não atualizar os valores "base" dinamicamente, já que são inalteráveis
      if (chave.includes("_base")) return;

      if (categoria === "status" && (chave === "pv_max" || chave === "pd_max")) {
        const valNum = Number(elemento.value);
        if (!agenteAtual.status) agenteAtual.status = {};
        const bonusHabs = calcularBonusHabilidadesStatus();
        if (chave === "pv_max") {
          const vig = parseInt(agenteAtual.atributos?.vigor) || 0;
          const cor = parseInt(agenteAtual.atributos?.corpo) || 0;
          const baseAtributos = Math.floor((vig + cor) / 5);
          const baseCalculada = baseAtributos + bonusHabs.bonusPvTotal;
          const mod = valNum > 0 ? (valNum - baseCalculada) : 0;
          agenteAtual.status.pv_max = valNum > 0 ? valNum : baseCalculada;
          agenteAtual.status.pv_max_mod = mod;
          const descPv = gerarDescricaoPvMax(agenteAtual.status.pv_max, baseAtributos, vig, cor, bonusHabs, mod);
          elemento.title = descPv;
          const labelPv = elemento.closest("label");
          if (labelPv) labelPv.title = descPv;
          atualizarCampoDebounced("status", "pv_max", agenteAtual.status.pv_max);
          atualizarCampoDebounced("status", "pv_max_mod", mod);
          return;
        } else {
          if (bonusHabs.temTatuagemArrepiante) {
            agenteAtual.status.pd_max = 1;
            agenteAtual.status.pd_max_mod = 0;
            const descPd = gerarDescricaoPdMax(1, 0, 0, 0, bonusHabs, 0);
            elemento.title = descPd;
            const labelPd = elemento.closest("label");
            if (labelPd) labelPd.title = descPd;
            atualizarCampoDebounced("status", "pd_max", 1);
            atualizarCampoDebounced("status", "pd_max_mod", 0);
            return;
          }
          const int = parseInt(agenteAtual.atributos?.inteligencia) || 0;
          const sab = parseInt(agenteAtual.atributos?.sabedoria) || 0;
          const baseAtributos = Math.floor((int + sab) / 5);
          const baseCalculada = baseAtributos + bonusHabs.bonusPdTotal;
          const mod = valNum > 0 ? (valNum - baseCalculada) : 0;
          agenteAtual.status.pd_max = valNum > 0 ? valNum : baseCalculada;
          agenteAtual.status.pd_max_mod = mod;
          const descPd = gerarDescricaoPdMax(agenteAtual.status.pd_max, baseAtributos, int, sab, bonusHabs, mod);
          elemento.title = descPd;
          const labelPd = elemento.closest("label");
          if (labelPd) labelPd.title = descPd;
          atualizarCampoDebounced("status", "pd_max", agenteAtual.status.pd_max);
          atualizarCampoDebounced("status", "pd_max_mod", mod);
          return;
        }
      }

      const valorTratado =
        elemento.type === "number"
          ? Number(elemento.value)
          : elemento.type === "checkbox"
            ? elemento.checked
            : elemento.value;

      if (!agenteAtual[categoria]) agenteAtual[categoria] = {};
      agenteAtual[categoria][chave] = valorTratado;

      if (categoria === "atributos") {
        if (chave !== "humanidade" && chave !== "carisma") {
          atualizarCalculosAutomaticos(true);
        }
        atualizarOrcamentoPericias();
      } else if (categoria === "pericias") {
        atualizarOrcamentoPericias();
      }

      // Envia APENAS o campo específico para a nuvem para não apagar edições de outros (ex: Mestre)
      atualizarCampoDebounced(categoria, chave, valorTratado);
    }
  });

  formFicha.addEventListener("change", (evento) => {
    if (isReadOnly) return;
    if (!agenteAtual) return;
    const elemento = evento.target;
    if (elemento.type === "file") return;

    const partes = elemento.id.split("-");
    if (partes.length === 2) {
      const categoria = partes[0];
      const chave = partes[1];
      if (chave.includes("_base")) return;

      if (categoria === "status" && (chave === "pv_max" || chave === "pd_max")) {
        if (!agenteAtual.status) agenteAtual.status = {};
        const valNum = Number(elemento.value);
        const bonusHabs = calcularBonusHabilidadesStatus();
        if (chave === "pv_max") {
          const vig = parseInt(agenteAtual.atributos?.vigor) || 0;
          const cor = parseInt(agenteAtual.atributos?.corpo) || 0;
          const baseAtributos = Math.floor((vig + cor) / 5);
          const baseCalculada = baseAtributos + bonusHabs.bonusPvTotal;
          if (!valNum || valNum <= 0) {
            elemento.value = baseCalculada > 0 ? baseCalculada : "";
            agenteAtual.status.pv_max = baseCalculada;
            agenteAtual.status.pv_max_mod = 0;
            const descPv = gerarDescricaoPvMax(baseCalculada, baseAtributos, vig, cor, bonusHabs, 0);
            elemento.title = descPv;
            const labelPv = elemento.closest("label");
            if (labelPv) labelPv.title = descPv;
            atualizarCampoDebounced("status", "pv_max", baseCalculada, true);
            atualizarCampoDebounced("status", "pv_max_mod", 0, true);
            return;
          }
          const mod = valNum - baseCalculada;
          agenteAtual.status.pv_max = valNum;
          agenteAtual.status.pv_max_mod = mod;
          const descPv = gerarDescricaoPvMax(valNum, baseAtributos, vig, cor, bonusHabs, mod);
          elemento.title = descPv;
          const labelPv = elemento.closest("label");
          if (labelPv) labelPv.title = descPv;
          atualizarCampoDebounced("status", "pv_max", valNum, true);
          atualizarCampoDebounced("status", "pv_max_mod", mod, true);
          return;
        } else {
          if (bonusHabs.temTatuagemArrepiante) {
            elemento.value = 1;
            agenteAtual.status.pd_max = 1;
            agenteAtual.status.pd_max_mod = 0;
            const descPd = gerarDescricaoPdMax(1, 0, 0, 0, bonusHabs, 0);
            elemento.title = descPd;
            const labelPd = elemento.closest("label");
            if (labelPd) labelPd.title = descPd;
            atualizarCampoDebounced("status", "pd_max", 1, true);
            atualizarCampoDebounced("status", "pd_max_mod", 0, true);
            return;
          }
          const int = parseInt(agenteAtual.atributos?.inteligencia) || 0;
          const sab = parseInt(agenteAtual.atributos?.sabedoria) || 0;
          const baseAtributos = Math.floor((int + sab) / 5);
          const baseCalculada = baseAtributos + bonusHabs.bonusPdTotal;
          if (!valNum || valNum <= 0) {
            elemento.value = baseCalculada > 0 ? baseCalculada : "";
            agenteAtual.status.pd_max = baseCalculada;
            agenteAtual.status.pd_max_mod = 0;
            const descPd = gerarDescricaoPdMax(baseCalculada, baseAtributos, int, sab, bonusHabs, 0);
            elemento.title = descPd;
            const labelPd = elemento.closest("label");
            if (labelPd) labelPd.title = descPd;
            atualizarCampoDebounced("status", "pd_max", baseCalculada, true);
            atualizarCampoDebounced("status", "pd_max_mod", 0, true);
            return;
          }
          const mod = valNum - baseCalculada;
          agenteAtual.status.pd_max = valNum;
          agenteAtual.status.pd_max_mod = mod;
          const descPd = gerarDescricaoPdMax(valNum, baseAtributos, int, sab, bonusHabs, mod);
          elemento.title = descPd;
          const labelPd = elemento.closest("label");
          if (labelPd) labelPd.title = descPd;
          atualizarCampoDebounced("status", "pd_max", valNum, true);
          atualizarCampoDebounced("status", "pd_max_mod", mod, true);
          return;
        }
      }

      const valorTratado =
        elemento.type === "number"
          ? Number(elemento.value)
          : elemento.type === "checkbox"
            ? elemento.checked
            : elemento.value;

      if (!agenteAtual[categoria]) agenteAtual[categoria] = {};
      agenteAtual[categoria][chave] = valorTratado;

      if (categoria === "atributos") {
        if (chave !== "humanidade" && chave !== "carisma") {
          atualizarCalculosAutomaticos(true);
        }
        atualizarOrcamentoPericias();
      } else if (categoria === "pericias") {
        atualizarOrcamentoPericias();
      }

      // Salva imediatamente com delay reduzido ao sair do campo
      atualizarCampoDebounced(categoria, chave, valorTratado, true);
    }
  });

  // Upload de Imagem na Seção da Foto
  const fotoUpload = document.getElementById("foto-upload");
  const fotoPreview = document.getElementById("foto-preview");
  const fotoPlaceholder = document.getElementById("foto-placeholder");
  if (fotoUpload && fotoPreview) {
    fotoUpload.addEventListener("change", (evento) => {
      const file = evento.target.files[0];
      if (!file) return;

      if (fotoPlaceholder) {
        fotoPlaceholder.style.display = "block";
        fotoPlaceholder.innerText = "Processando...";
        fotoPreview.style.display = "none";
      }

      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          // Redimensionar e comprimir
          const MAX_WIDTH = 400;
          const MAX_HEIGHT = 400;
          let width = img.width;
          let height = img.height;

          if (width > height) {
            if (width > MAX_WIDTH) {
              height *= MAX_WIDTH / width;
              width = MAX_WIDTH;
            }
          } else {
            if (height > MAX_HEIGHT) {
              width *= MAX_HEIGHT / height;
              height = MAX_HEIGHT;
            }
          }

          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");

          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, width, height);

          ctx.drawImage(img, 0, 0, width, height);

          const base64Img = canvas.toDataURL("image/jpeg", 0.7);

          fotoPreview.src = base64Img;
          fotoPreview.style.display = "block";
          if (fotoPlaceholder) {
            fotoPlaceholder.style.display = "none";
            fotoPlaceholder.innerText = "Clique aqui para anexar a Foto";
          }

          if (!agenteAtual) return;
          if (!agenteAtual.perfil) agenteAtual.perfil = {};
          agenteAtual.perfil.foto_img = base64Img;

          updateDoc(doc(db, "agentes", String(agenteId)), {
            "perfil.foto_img": base64Img,
          }).catch((e) => {
            console.error("Erro ao salvar foto:", e);
            alert(
              "Falha ao salvar a imagem da Foto: Você não tem permissão para editar esta ficha.",
            );
          });
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
      evento.target.value = "";
    });
  }

  // Upload de Imagem na Seção da Marca
  const marcaUpload = document.getElementById("marca-upload");
  const marcaPreview = document.getElementById("marca-preview");
  const marcaPlaceholder = document.getElementById("marca-placeholder");
  if (marcaUpload && marcaPreview) {
    marcaUpload.addEventListener("change", (evento) => {
      const file = evento.target.files[0];
      if (!file) return;

      if (marcaPlaceholder) {
        marcaPlaceholder.style.display = "block";
        marcaPlaceholder.innerText = "Processando...";
        marcaPreview.style.display = "none";
      }

      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          // Redimensionar e comprimir
          const MAX_WIDTH = 400;
          const MAX_HEIGHT = 400;
          let width = img.width;
          let height = img.height;

          if (width > height) {
            if (width > MAX_WIDTH) {
              height *= MAX_WIDTH / width;
              width = MAX_WIDTH;
            }
          } else {
            if (height > MAX_HEIGHT) {
              width *= MAX_HEIGHT / height;
              height = MAX_HEIGHT;
            }
          }

          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");

          // Adiciona um fundo branco para evitar que imagens PNG transparentes fiquem com fundo preto no JPEG
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, width, height);

          ctx.drawImage(img, 0, 0, width, height);

          // Comprime para JPEG (formato universal) com qualidade de 70% para garantir tamanho mínimo
          const base64Img = canvas.toDataURL("image/jpeg", 0.7);

          marcaPreview.src = base64Img;
          marcaPreview.style.display = "block";
          if (marcaPlaceholder) {
            marcaPlaceholder.style.display = "none";
            marcaPlaceholder.innerText = "Clique aqui para anexar a Marca"; // Reseta o texto
          }

          if (!agenteAtual) return;
          if (!agenteAtual.habilidades) agenteAtual.habilidades = {};
          agenteAtual.habilidades.marca_img = base64Img;

          // Salva APENAS a imagem para não haver conflito de versão com textos
          updateDoc(doc(db, "agentes", String(agenteId)), {
            "habilidades.marca_img": base64Img,
          }).catch((e) => {
            console.error("Erro ao salvar marca:", e);
            alert(
              "Falha ao salvar a imagem da Marca: Você não tem permissão para editar esta ficha.",
            );
          });
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file); // Lê a imagem e converte para texto Base64 compatível com LocalStorage
      evento.target.value = ""; // Limpa o input para permitir selecionar a mesma imagem novamente se necessário
    });
  }

  // Exportar Ficha (Download JSON)
  window.exportarFicha = function () {
    if (!agenteAtual) return;
    const dataStr = JSON.stringify(agenteAtual, null, 2);
    const blob = new Blob([dataStr], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Ficha_${agenteAtual.identidade.nome || "Agente_Desconhecido"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Importar Ficha Atual (Substitui os dados da ficha sendo editada)
  const inputImportarFicha = document.getElementById("importar-ficha-atual");
  if (inputImportarFicha) {
    inputImportarFicha.addEventListener("change", (evento) => {
      const file = evento.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async (e) => {
        try {
          const dadosImportados = JSON.parse(e.target.result);
          dadosImportados.id = agenteId; // Mantém o ID atual para sobrescrever a ficha sendo editada

          // Garante que a ficha não mude de dono nem de campanha caso o JSON seja de outra sessão
          if (agenteAtual) {
            dadosImportados.campaignId = agenteAtual.campaignId;
            dadosImportados.userId = agenteAtual.userId;
          }

          await salvarAgenteNuvem(normalizarAgente(dadosImportados));
          alert("Ficha importada e atualizada com sucesso!");
          location.reload(); // Recarrega para aplicar os novos dados na tela
        } catch (err) {
          alert(
            "Erro ao importar a ficha. Verifique se o arquivo JSON é válido.",
          );
        }
        inputImportarFicha.value = "";
      };
      reader.readAsText(file);
    });
  }

  // Força o salvamento imediato e volta para o menu principal
  window.voltarParaMenu = async function () {
    if (Object.keys(pendingUpdates).length > 0) {
      clearTimeout(saveTimeoutFicha);
      const updates = { ...pendingUpdates };
      pendingUpdates = {};
      await updateDoc(doc(db, "agentes", String(agenteId)), updates);
    }
    window.location.assign("./index.html");
  };

  // Apenas carrega a ficha após confirmar que o usuário está autenticado
  onAuthStateChanged(auth, (user) => {
    if (user) {
      currentUser = user;
      carregarFichaNaTela();
    } else {
      window.location.assign("./index.html");
    }
  });
}
