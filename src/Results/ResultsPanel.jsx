import React, { useState, useEffect } from 'react';
import './ResultsPanel.css';
import useGameStore from '../../store/gameStore';
import GlobalTimer, { WaitingTimer } from '../GlobalTimer';
import { FIELD_WORK_BLOCKS, LEGACY_5GS_BLOCK } from '../FieldWork/Fieldworkdata';
import BudgetBar from '../Budgetbar.jsx';
import { getSocket } from '../apiHelpers';
import ResultsPanelTour from './ResultsPanelTour';
import { WORK_SCENE_MAP, getScenario, resolveSceneImage, resolveSceneDesc } from '../Research/sceneUtils.js';
import GeologyInfoCard from './GeologyInfoCard';
import PipelineCompletionModal from '../Research/PipelineCompletionModal';
import { getDisplayCellRef } from '../RegionMap/regionMapRotation';
import { getCompanyWorkResults } from './companyWorkResults.js';

const renderWithSup = (text) => {
  if (!text) return null;
  return text.split(', ').map((segment, si) => (
    <div key={si}>
      {segment.split(/(\^\d+)/).map((part, i) =>
        /^\^\d+$/.test(part) ? <sup key={i}>{part.slice(1)}</sup> : part
      )}
    </div>
  ));
};


const TABLE_COLUMNS = [
  { mobWorkId: 'srr_2d', label: 'СРР 2D', color: 'gray' },
  { mobWorkId: 'srr_3d', label: 'СРР 3D', color: 'gray' },
  { mobWorkId: '1pr', label: '1ПО', color: 'orange' },
  { mobWorkId: '3r', label: '3Р', color: 'orange' },
  { mobWorkId: 'drilling_5gs', label: 'ГС', color: 'beige' },
  { mobWorkId: 'drilling_6gs', label: 'ГС с МГРП', color: 'beige' },
  { mobWorkId: 'drilling_7mzs', label: 'МЗС', color: 'beige' },
  { mobWorkId: 'testing', label: 'ППД', color: 'beige' },
  { mobWorkId: 'mun', label: 'МУН', color: 'beige' },
  { mobWorkId: 'depression', label: 'Бурение\nна депрессии', color: 'blue' },
  { mobWorkId: 'bsko', label: 'БСКО', color: 'blue' },
  { mobWorkId: 'ppd', label: 'Перевод\nв ППД', color: 'blue' },
  { mobWorkId: '3bs', label: 'ЗБС', color: 'blue' },
];

const COLOR_MAP = { gray: '#9e9e9e', orange: '#e67e22', beige: '#c8a96e', blue: '#5b8dd9' };
const GROUP_BG = { gray: '#f0f0f0', orange: '#ffd8b1', beige: '#f5e8d0', blue: '#c6e2ff' };
const STATUS_LABEL = { done: 'Выполнено', noWork: 'Нет работ', failed: 'Провал', noResearch: 'Нет НИР' };


const getSelectionsForYear = (fwData, year) => {
  if (!fwData) return null;
  if (fwData.selectionsByYear) return fwData.selectionsByYear[year] || null;
  if (fwData.byYear) return fwData.byYear[year]?.selections || null;
  return fwData.selections || null;
};

const getCostForYear = (fwData, year) => {
  if (!fwData) return 0;
  if (fwData.metaByYear) return fwData.metaByYear[year]?.totalCost || 0;
  if (fwData.byYear) return fwData.byYear[year]?.totalCost || 0;
  return fwData.totalCost || 0;
};

const getQualityForYear = (fwData, year) => {
  if (!fwData) return 0;
  if (fwData.metaByYear) return fwData.metaByYear[year]?.qualityScore || 0;
  if (fwData.byYear) return fwData.byYear[year]?.qualityScore || 0;
  return fwData.qualityScore || 0;
};

const getWorkedYears = (fwData) => {
  if (!fwData) return [];
  const src = fwData.selectionsByYear || (fwData.byYear
    ? Object.fromEntries(Object.entries(fwData.byYear).map(([y, d]) => [y, d?.selections]))
    : fwData.selections ? { 1: fwData.selections } : {});
  return Object.keys(src)
    .map(Number)
    .filter(y => src[y] && Object.keys(src[y]).length > 0)
    .sort((a, b) => a - b);
};

const getTotalCostAllYears = (fwData) => {
  if (!fwData) return 0;
  if (fwData.metaByYear) return Object.values(fwData.metaByYear).reduce((s, m) => s + (m?.totalCost || 0), 0);
  if (fwData.byYear) return Object.values(fwData.byYear).reduce((s, d) => s + (d?.totalCost || 0), 0);
  return fwData.totalCost || 0;
};


const WorkCell = ({ block, selections, year, sceneImg, sceneDesc, completedByCompany = false }) => {
  if (!block || (!selections && !completedByCompany)) return <div className="rp-empty-cell" />;
  const chosen = block.cards.map(card => {
    const rank = selections?.[card.cardId];
    if (rank == null) return null;
    const opt = card.options.find(o => o.rank === rank);
    return opt ? { title: card.cardTitle, param: opt.param, cost: opt.cost } : null;
  }).filter(Boolean);
  if (!chosen.length && !completedByCompany) return <div className="rp-empty-cell" />;
  const clr = COLOR_MAP[block.groupColor] || '#aaa';
  return (
    <div className="rp-work-cell" style={{ borderColor: clr }}>
      <div className="rp-work-cell-head" style={{ background: clr }}>
        {year != null && (
          <span style={{ fontSize: '0.68rem', opacity: 0.9, fontWeight: 600 }}>
            год {year}
          </span>
        )}
      </div>
      {sceneImg ? (
        <div className="rp-work-cell-img-wrap">
          <img src={sceneImg} alt={block.title} className="rp-work-cell-img" />
          <div className="rp-work-cell-body rp-work-cell-body--overlay" />
        </div>
      ) : (
        <div className="rp-work-cell-body">
          {completedByCompany && <div>Изображение результата отсутствует</div>}
          {chosen.map((c, i) => (
            <div key={i} className="rp-work-param">
              <div className="rp-work-param-label">{c.title}</div>
              <div className="rp-work-param-val">{c.param}</div>
            </div>
          ))}
        </div>
      )}
      {sceneDesc && <div className="rp-work-cell-desc">{renderWithSup(sceneDesc)}</div>}
    </div>
  );
};


const MultiYearCell = ({ block, altBlock, fwData, workedYears, scenario, evScoreByYear }) => {
  if (!workedYears.length) return <div className="rp-empty-cell" />;
  const yearsWithData = workedYears.filter(y => {
    const s = getSelectionsForYear(fwData, y);
    return (block && s && block.cards.some(c => s[c.cardId] != null))
        || (altBlock && s && altBlock.cards.some(c => s[c.cardId] != null));
  });
  if (!yearsWithData.length) return <div className="rp-empty-cell" />;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {yearsWithData.map(y => {
        const s = getSelectionsForYear(fwData, y);
        const hasPrimary = block && s && block.cards.some(c => s[c.cardId] != null);
        const activeBlock = hasPrimary ? block : altBlock;
        const avgRank = fwData?.metaByYear?.[y]?.avgRank ?? null;
        const evScore = evScoreByYear?.[y] ?? 0;
        const sceneOk = scenario != null && evScore >= 0 && avgRank != null;
        const sceneImg = sceneOk ? resolveSceneImage(scenario, activeBlock.mobWorkId, avgRank, 'к') : null;
        const sceneDesc = sceneOk ? resolveSceneDesc(scenario, activeBlock.mobWorkId, avgRank) : null;
        return (
          <WorkCell
            key={y}
            block={activeBlock}
            selections={s}
            year={y}
            sceneImg={sceneImg}
            sceneDesc={sceneDesc}
          />
        );
      })}
    </div>
  );
};

const YearSummary = ({ rows }) => (
  <div style={{ margin: '1.25rem 0', textAlign: 'left' }}>
    <div style={{ fontWeight: 700, color: '#263238', marginBottom: 8 }}>Результаты вашей команды</div>
    {rows.length ? rows.map(row => (
      <div key={row.cellRef} style={{ background: '#f7f9f8', borderRadius: 8, padding: '9px 12px', marginBottom: 6 }}>
        <div style={{ fontWeight: 700, color: '#263238', marginBottom: 3 }}>{row.name}</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px', fontSize: '0.85rem', color: '#455a54' }}>
          <span>События: {row.score >= 0 ? '+' : ''}{row.score} очков</span>
          <span>Полевые работы: {row.hasWork ? `${row.quality}% качества` : 'нет работ'}</span>
          <span>Затраты: {row.cost} млн</span>
        </div>
      </div>
    )) : <div style={{ color: '#666' }}>Участков в этом году нет</div>}
  </div>
);


const WaitingModal = ({ year, readyCount, totalCount, isLastYear, teams, readyTeamIds, summary }) => (
  <div style={{
    position: 'fixed', inset: 0,
    background: 'rgba(0,0,0,0.82)',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    zIndex: 4000,
  }}>
    <div style={{
      background: '#fff', borderRadius: 16, padding: '2.5rem',
      maxWidth: 620, width: '90%', maxHeight: '85vh', overflowY: 'auto',
      boxShadow: '0 10px 50px rgba(0,0,0,0.4)',
      textAlign: 'center',
    }}>
      <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>⏳</div>
      <h3 style={{ color: '#2e7d32', marginBottom: '0.5rem', fontSize: '1.4rem' }}>
        {isLastYear ? 'Ожидание завершения игры' : 'Готовность команд'}
      </h3>
      <p style={{ color: '#666', marginBottom: '1.5rem' }}>
        Переход произойдёт по общему таймеру или по команде администратора
      </p>

      <YearSummary rows={summary} />

      <div style={{ background: '#f0f0f0', borderRadius: 8, height: 12, marginBottom: '1rem', overflow: 'hidden' }}>
        <div style={{
          width: `${(readyCount / Math.max(totalCount, 1)) * 100}%`,
          height: '100%',
          background: '#2fa394',
          borderRadius: 8,
          transition: 'width 0.4s ease',
        }} />
      </div>

      <div style={{ fontSize: '1.1rem', fontWeight: 700, color: '#333', marginBottom: '1rem' }}>
        {readyCount} / {totalCount} команд готовы
      </div>

      {(teams.length > 0 || readyTeamIds.length > 0) && (
        <div style={{ textAlign: 'left', background: '#f8f9fa', borderRadius: 8, padding: '0.75rem 1rem' }}>
          <div style={{ fontWeight: 700, marginBottom: 5 }}>Готовность команд</div>
          {(teams.length ? teams : readyTeamIds.map(id => ({ id, name: `Команда ${id}`, ready: true }))).map(team => (
            <div key={team.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', fontSize: '0.9rem', color: '#444' }}>
              <span style={{ color: team.ready ? '#2fa394' : '#d97706', fontWeight: 700 }}>{team.ready ? '✓' : '…'}</span>
              {team.name || `Команда ${team.id}`} — {team.ready ? 'готова' : 'ожидаем'}
            </div>
          ))}
        </div>
      )}

      <p style={{ marginTop: '1rem', fontSize: '0.8rem', color: '#aaa' }}>
        <WaitingTimer />
      </p>
    </div>
  </div>
);


const ConfirmYearModal = ({ globalYear, isLastYear, onConfirm, onCancel }) => (
  <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 3000 }}>
    <div style={{ background: '#fff', borderRadius: 12, padding: '2.5rem', maxWidth: 620, width: '90%', maxHeight: '85vh', overflowY: 'auto', boxShadow: '0 10px 40px rgba(0,0,0,0.3)' }}>
      <h3 style={{ textAlign: 'center', color: '#2e7d32', marginBottom: '1rem', fontSize: '1.4rem' }}>
        {isLastYear ? 'Завершить игру?' : `Завершить год ${globalYear}?`}
      </h3>
      <p style={{ textAlign: 'center', color: '#555', marginBottom: '0.5rem' }}>
        {isLastYear
          ? 'Это последний год. После подтверждения игра завершится.'
          : `Все данные года ${globalYear} сохранены. Начнётся год ${globalYear + 1} с новыми работами.`}
      </p>
      <div style={{ display: 'flex', gap: '1rem', marginTop: '1.5rem' }}>
        <button onClick={onConfirm} style={{ flex: 1, padding: '1rem', background: isLastYear ? '#c62828' : '#2fa394', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: '1.1rem', cursor: 'pointer' }}>
          {isLastYear ? 'Завершить игру' : `Да, перейти к году ${globalYear + 1}`}
        </button>
        <button onClick={onCancel} style={{ flex: 1, padding: '1rem', background: '#f0f0f0', color: '#333', border: 'none', borderRadius: 8, fontWeight: 700, cursor: 'pointer' }}>
          Отмена
        </button>
      </div>
    </div>
  </div>
);


const ResultsPanel = ({ onComplete, onBack, onMenu }) => {
  const {
    player, research, events, fieldWork, gridCells, licenseUnits, cellScenarios, results,
    advanceToNextYear, resetEventCardsForNewYear, applyYearTransitionForAllLUs,
    game, setGlobalPhase, setNavigateToRefusal, setResultsYearEnd,
  } = useGameStore();
  const displayCellRef = ref => getDisplayCellRef(ref, player.sessionConfig?.regionMapRotation);

  const globalTimer = useGameStore(s => s.globalTimer);
  const timeRemaining = globalTimer.timeRemaining;
  const globalYear = globalTimer?.currentYear ?? game?.currentYear ?? 1;
  const isLastYear = globalYear >= 10;

  useEffect(() => { setGlobalPhase('RESULTS'); }, []);

  const yearEnd = results.yearEnd?.year === globalYear ? results.yearEnd : null;
  const showConfirm = yearEnd?.step === 'confirm';
  const showPipelineModal = yearEnd?.step === 'pipeline';
  const waiting = yearEnd?.step === 'waiting';
  const readyCount = yearEnd?.readyCount || 0;
  const totalCount = yearEnd?.totalCount || 0;
  const readyTeamIds = yearEnd?.readyTeamIds || [];
  const waitingTeams = yearEnd?.teams || [];
  const setShowConfirm = (value) => setResultsYearEnd({ step: value ? 'confirm' : null });
  const setShowPipelineModal = (value) => setResultsYearEnd({ step: value ? 'pipeline' : null });
  const setWaiting = (value) => setResultsYearEnd(value
    ? { step: 'waiting', readyCount: 0, totalCount: 0, readyTeamIds: [], teams: [] }
    : { step: null });
  const setReadyCount = (value) => setResultsYearEnd({ readyCount: value });
  const setTotalCount = (value) => setResultsYearEnd({ totalCount: value });
  const [finishError, setFinishError] = useState('');

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const onYearAdvanced = ({ year }) => {
      setWaiting(false);
      resetEventCardsForNewYear(year);
      applyYearTransitionForAllLUs(year - 1);
      onComplete();
    };

    const onGameOver = () => {
      setWaiting(false);
      onComplete();
    };
    socket.on('year:advanced', onYearAdvanced);
    socket.on('game:over', onGameOver);

    return () => {
      socket.off('year:advanced', onYearAdvanced);
      socket.off('game:over', onGameOver);
    };
  }, []);

  const ownedLUs = Object.values(gridCells.owned).map(c => ({
    cellRef: c.cellRef,
    name: c.name?.replace(c.cellRef, displayCellRef(c.cellRef)) || `Участок ${displayCellRef(c.cellRef)}`,
  }));
  const yearSummary = ownedLUs.map(lu => {
    const work = fieldWork.selectionsByLU[lu.cellRef];
    return {
      cellRef: lu.cellRef,
      name: lu.name,
      score: events.lineScores?.[lu.cellRef] ?? 0,
      hasWork: Object.keys(getSelectionsForYear(work, globalYear) || {}).length > 0,
      quality: getQualityForYear(work, globalYear),
      cost: getCostForYear(work, globalYear),
    };
  });

  const [activeLUId, setActiveLUId] = useState(() => ownedLUs[0]?.cellRef || null);
  const activeLU = ownedLUs.find(l => l.cellRef === activeLUId) || ownedLUs[0] || null;
  const activeFwData = activeLU ? (fieldWork.selectionsByLU[activeLU.cellRef] || null) : null;
  const workedYears = getWorkedYears(activeFwData);
  const companyWorkResults = activeLU
    ? getCompanyWorkResults(activeLU.cellRef, gridCells.owned)
    : [];

  const blockByMobId = {};
  FIELD_WORK_BLOCKS.forEach(b => { blockByMobId[b.mobWorkId] = b; });

  const getLUStatus = (cellRef) => {
    const sc = events.lineScores?.[cellRef] ?? 0;
    const fw = fieldWork.selectionsByLU[cellRef];
    const rp = research.progressByLU[cellRef];
    if (sc < 0) return 'failed';
    if (getWorkedYears(fw).length > 0) return 'done';
    if (getCompanyWorkResults(cellRef, gridCells.owned).length > 0) return 'done';
    if (!rp?.mobilizedColumns?.length) return 'noResearch';
    return 'noWork';
  };


  // После отказа пятого года раскрываем геологию оставшегося участка.
  const scenarioReveal = globalYear > 5 ? ownedLUs : [];

  const handleFinishYear = () => {
    setFinishError('');
    setShowConfirm(true);
  };

  useEffect(() => {
    if (player.sessionId || timeRemaining > 0 || showConfirm || showPipelineModal || waiting) return;
    const frame = window.requestAnimationFrame(() => {
      handleFinishYear();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [timeRemaining, showConfirm, showPipelineModal, waiting, globalYear]);

  const confirmFinishYear = () => {
    setShowConfirm(false);
    setFinishError('');

    if (globalYear === 8 && !showPipelineModal) {
      setShowPipelineModal(true);
      return;
    }
    setShowPipelineModal(false);

    const refusalKeepCount = globalYear === 3 ? 2 : globalYear === 5 ? 1 : null;
    if (!player.sessionId && refusalKeepCount !== null && ownedLUs.length > refusalKeepCount) {
      setNavigateToRefusal(true);
      return;
    }

    const socket = getSocket();
    if (player.sessionId && !socket?.connected) {
      setFinishError('Нет связи с сервером. Повторите завершение года после подключения.');
      return;
    }
    const isOnline = !!(socket?.connected && player.sessionId);

    if (isLastYear) {
      if (isOnline) {
        setWaiting(true);
        setReadyCount(0);
        socket.timeout(10000).emit('year:ready', { year: globalYear }, (error, res) => {
          if (error || !res?.ok) {
            setWaiting(false);
            setFinishError(error ? 'Не удалось подтвердить завершение года. Повторите попытку.'
              : res?.error === 'REFUSAL_REQUIRED' ? 'Сначала завершите отказ от участков.'
                  : 'Сервер не подтвердил завершение года. Повторите попытку.');
            return;
          }
          if (res) {
            setReadyCount(res.readyCount);
            setTotalCount(res.totalCount);
          }
        });
      } else {
        onComplete();
      }
      return;
    }

    if (isOnline) {
      setWaiting(true);
      setReadyCount(0);
      socket.timeout(10000).emit('year:ready', { year: globalYear }, (error, res) => {
        if (error || !res?.ok) {
          setWaiting(false);
          setFinishError(error ? 'Не удалось подтвердить завершение года. Повторите попытку.'
            : res?.error === 'REFUSAL_REQUIRED' ? 'Сначала завершите отказ от участков.'
                : 'Сервер не подтвердил завершение года. Повторите попытку.');
          return;
        }
        if (res) {
          setReadyCount(res.readyCount);
          setTotalCount(res.totalCount);
        }
      });
    } else {
      const nextYear = globalYear + 1;
      resetEventCardsForNewYear(nextYear);
      applyYearTransitionForAllLUs(globalYear);
      onComplete();
      setTimeout(() => { advanceToNextYear(); }, 0);
    }
  };

  const totalSpent =
    Object.values(research.progressByLU).reduce((s, p) => s + (p.totalSpent || 0), 0) +
    (fieldWork.totalSpent || 0) +
    (events.totalMoneySpent || 0) +
    (licenseUnits?.owned ?? []).reduce((s, lu) => s + (lu.cost || 0), 0) +
    Object.values(gridCells?.owned ?? {}).reduce((s, c) => s + (c.auctionPrice || 0), 0);

  return (
    <div className="rp-panel">

      <div className="rp-nav-controls">
        <button className="rp-nav-btn rp-nav-btn-back" onClick={onBack}>← Назад</button>
        <button className="rp-nav-btn rp-nav-btn-back" onClick={onMenu}>В меню</button>
        <button className="rp-nav-btn rp-nav-btn-finish" onClick={handleFinishYear}>
          {isLastYear ? '🏁 Завершить игру' : `✓ Завершить год ${globalYear}`}
        </button>
      </div>
      {finishError && <p role="alert" style={{ margin: '8px 0', color: '#c62828', fontWeight: 600 }}>{finishError}</p>}

      <GlobalTimer />

      <div className="rp-lu-switcher">
        <span className="rp-lu-switcher-label">Выберите участок:</span>
        <div style={{ display: 'flex', gap: 24, alignItems: 'flex-start' }}>
          <div className="rp-lu-switcher-row">
            {ownedLUs.map(lu => {
              const status = getLUStatus(lu.cellRef);
              const isActive = lu.cellRef === activeLUId;
              const score = events.lineScores?.[lu.cellRef] ?? 0;
              const mob = research.progressByLU[lu.cellRef]?.mobilizedColumns?.length || 0;
              const fw = fieldWork.selectionsByLU[lu.cellRef];
              const fwCostBadge = getTotalCostAllYears(fw);
              const wYears = getWorkedYears(fw);
              return (
                <div
                  key={lu.cellRef}
                  onClick={() => setActiveLUId(lu.cellRef)}
                  className={['rp-lu-card', isActive ? 'rp-lu-card--active' : '', `rp-lu-card--${status}`].join(' ')}
                >
                  {isActive && <span className="rp-lu-check"></span>}
                  <div className="rp-lu-ref">{displayCellRef(lu.cellRef)}</div>
                  <div className="rp-lu-name">{lu.name}</div>
                  <div className="rp-lu-badges">
                    {mob > 0 && <span className="rp-badge rp-badge-mob">{mob} НИР</span>}
                    {score !== 0 && (
                      <span className={`rp-badge ${score >= 0 ? 'rp-badge-pos' : 'rp-badge-neg'}`}>
                        {score >= 0 ? '+' : ''}{score}
                      </span>
                    )}
                    {fwCostBadge > 0 && <span className="rp-badge rp-badge-cost">{fwCostBadge} млн</span>}
                    {wYears.length > 1 && (
                      <span className="rp-badge" style={{ background: '#e8f0fe', color: '#3a5fc8', border: '1px solid #b0c4ef' }}>
                        г. {wYears.join(', ')}
                      </span>
                    )}
                  </div>
                  <div className="rp-lu-status-lbl">{STATUS_LABEL[status] || status}</div>
                </div>
              );
            })}
          </div>

          {scenarioReveal.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {scenarioReveal.map(lu => <GeologyInfoCard key={lu.cellRef} cellRef={lu.cellRef} />)}
            </div>
          )}
        </div>
        <div style={{ marginTop: '12px' }}>
          <BudgetBar budget={player.budget} spent={totalSpent} theme="light" />
        </div>
      </div>

      {activeLU && (
        <div className="rp-table-section">
          <div className="rp-table-scroll">
            <table className="rp-table">
              <thead>
                <tr>
                  <th className="rp-th rp-th-lu">Год / участок</th>
                  {TABLE_COLUMNS.map(col => (
                    <th
                      key={col.mobWorkId}
                      className="rp-th"
                      style={{ background: GROUP_BG[col.color], borderBottom: `3px solid ${COLOR_MAP[col.color]}` }}
                    >
                      {col.label.split('\n').map((l, i, a) => (
                        <span key={i}>{l}{i < a.length - 1 && <br />}</span>
                      ))}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {companyWorkResults.length > 0 && (
                  <tr style={{ background: '#f8f9fa' }}>
                    <td className="rp-td rp-td-lu">
                      <div className="rp-lu-info">
                        <div className="rp-lu-info-ref">{displayCellRef(activeLU.cellRef)}</div>
                        <div className="rp-lu-info-name">Работы материнской компании</div>
                      </div>
                    </td>
                    {TABLE_COLUMNS.map(col => {
                      if (!companyWorkResults.includes(col.mobWorkId)) {
                        return <td key={col.mobWorkId} className="rp-td"><div className="rp-empty-cell" /></td>;
                      }
                      const block = blockByMobId[col.mobWorkId];
                      const scenario = getScenario(activeLU.cellRef);
                      const rank = Math.min(cellScenarios[activeLU.cellRef].rank ?? 1, WORK_SCENE_MAP[col.mobWorkId].rows);
                      return (
                        <td key={col.mobWorkId} className="rp-td">
                          <WorkCell
                            block={block}
                            completedByCompany
                            sceneImg={resolveSceneImage(scenario, col.mobWorkId, rank, 'к')}
                            sceneDesc={resolveSceneDesc(scenario, col.mobWorkId, rank)}
                          />
                        </td>
                      );
                    })}
                  </tr>
                )}
                {workedYears.length === 0 && companyWorkResults.length === 0 && (
                  <tr>
                    {TABLE_COLUMNS.map(col => (
                      <td key={col.mobWorkId} className="rp-td"><div className="rp-empty-cell" /></td>
                    ))}
                  </tr>
                )}

                {workedYears.length > 0 && (() => {
                  const scenario = getScenario(activeLU.cellRef);
                  const evScoreByYear = {};
                  for (let y = 1; y <= globalYear; y++) {
                    evScoreByYear[y] = y < globalYear
                      ? (events.historyByYear?.[y]?.lineScores?.[activeLU.cellRef] ?? 0)
                      : (events.lineScores?.[activeLU.cellRef] ?? 0);
                  }
                  return (
                    <tr style={{ background: '#f8f9fa' }}>
                      <td className="rp-td rp-td-lu">
                        <div className="rp-lu-info">
                          <div className="rp-lu-info-ref">{displayCellRef(activeLU.cellRef)}</div>
                          <div className="rp-lu-info-name">{activeLU.name}</div>
                        </div>
                      </td>
                      {TABLE_COLUMNS.map(col => {
                        const primaryBlock = blockByMobId[col.mobWorkId];
                        const altBlock = col.mobWorkId === 'drilling_5gs'
                          ? LEGACY_5GS_BLOCK
                          : col.altMobWorkId ? blockByMobId[col.altMobWorkId] : null;
                        return (
                          <td key={col.mobWorkId} className="rp-td">
                            {workedYears.length === 1
                              ? (() => {
                                const y = workedYears[0];
                                const sels = getSelectionsForYear(activeFwData, y);
                                const hasPrimary = primaryBlock && sels && primaryBlock.cards.some(c => sels[c.cardId] != null);
                                const hasAlt = !hasPrimary && altBlock && sels && altBlock.cards.some(c => sels[c.cardId] != null);
                                const block = hasPrimary ? primaryBlock : (hasAlt ? altBlock : null);
                                if (!block) return <div className="rp-empty-cell" />;
                                const avgRank = activeFwData?.metaByYear?.[y]?.avgRank ?? null;
                                const evScore = evScoreByYear[y] ?? 0;
                                const sceneOk = scenario != null && evScore >= 0 && avgRank != null;
                                const sceneImg = sceneOk ? resolveSceneImage(scenario, block.mobWorkId, avgRank, 'к') : null;
                                const sceneDesc = sceneOk ? resolveSceneDesc(scenario, block.mobWorkId, avgRank) : null;
                                return <WorkCell block={block} selections={sels} year={null} sceneImg={sceneImg} sceneDesc={sceneDesc} />;
                              })()
                              : <MultiYearCell
                                  block={primaryBlock}
                                  altBlock={altBlock}
                                  fwData={activeFwData}
                                  workedYears={workedYears}
                                  scenario={scenario}
                                  evScoreByYear={evScoreByYear}
                                />
                            }
                          </td>
                        );
                      })}
                    </tr>
                  );
                })()}

              </tbody>
            </table>
          </div>
        </div>
      )}

      {showConfirm && (
        <ConfirmYearModal
          globalYear={globalYear} isLastYear={isLastYear}
          onConfirm={confirmFinishYear} onCancel={() => setShowConfirm(false)}
        />
      )}

      {showPipelineModal && (
        <PipelineCompletionModal ownedCells={gridCells.owned} allTeamsCells={gridCells.allTeams}
          onContinue={confirmFinishYear} />
      )}

      {waiting && (
        <WaitingModal
          year={globalYear}
          readyCount={readyCount}
          totalCount={totalCount}
          isLastYear={isLastYear}
          teams={waitingTeams}
          readyTeamIds={readyTeamIds}
          summary={yearSummary}
        />
      )}
      <ResultsPanelTour globalYear={globalYear} onDone={() => {}} />
    </div>
  );
};

export default ResultsPanel;
