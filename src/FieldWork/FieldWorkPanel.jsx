import React, { useState, useEffect, useCallback, useRef } from 'react';
import { FIELD_WORK_BLOCKS, LEGACY_5GS_BLOCK, isLegacy5GsSelection, calculateTotalCost, calculateQualityScore, areFieldWorkCardsComplete } from './Fieldworkdata';
import useGameStore from '../../store/gameStore';
import GlobalTimer, { WaitingTimer } from '../GlobalTimer';
import styles from './FieldWorkPanel.module.css';
import BudgetBar from '../Budgetbar.jsx';
import { getSocket } from '../apiHelpers';
import FieldWorkPanelTour from './Fieldworkpaneltour';
import { getDisplayCellRef } from '../RegionMap/regionMapRotation';



const GRP_LBL = {
  gray: 'СРР (сейсморазведочные работы)',
  orange: 'ГРР (геологоразведочные работы)',
  beige: 'Бурение',
  blue: 'Добыча',
};
const ST_TXT = { ready: 'Готов', done: 'Выбрано', failed: 'Провал', noResearch: 'Нет НИР' };

const calcAvgRank = (selections, blocks) => {
  let sum = 0, count = 0;
  blocks.forEach(block => {
    block.cards.forEach(card => {
      const rank = selections[card.cardId];
      if (rank != null) { sum += rank; count++; }
    });
  });
  if (count === 0) return null;
  return Math.ceil(sum / count);
};


const FieldWorkPanel = ({ onComplete, currentLU: currentLUProp, onBack, onMenu }) => {
  const { player, gridCells, research, fieldWork, events, licenseUnits, connectionStatus,
    resetEventCardsForNewYear, applyYearTransitionForAllLUs, advanceToNextYear,
    setNavigateToRefusal, setFieldWorkUI,
  } = useGameStore();
  const displayCellRef = ref => getDisplayCellRef(ref, player.sessionConfig?.regionMapRotation);
  const { setGlobalPhase } = useGameStore();
  const globalYear = useGameStore(s => s.game.currentYear);
  const timeRemaining = useGameStore(s => s.globalTimer.timeRemaining);
  const isLastYear = globalYear >= 10;
  const [savedToast, setSavedToast] = useState(false);
  const toastTimerRef = useRef(null);
  const [showYearEndModal, setShowYearEndModal] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [readyCount, setReadyCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);


  useEffect(() => {
    setGlobalPhase('FIELD_WORK');
  }, []);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const onYearAdvanced = ({ year }) => {
      setWaiting(false);
      resetEventCardsForNewYear(year);
      applyYearTransitionForAllLUs(year - 1);
      onComplete();
    };

    const onReadyStatus = ({ readyCount: rc, totalCount: tc }) => {
      setReadyCount(rc);
      setTotalCount(tc);
    };

    const onGameOver = () => {
      setWaiting(false);
      onComplete();
    };

    socket.on('year:advanced', onYearAdvanced);
    socket.on('year:ready_status', onReadyStatus);
    socket.on('game:over', onGameOver);

    return () => {
      socket.off('year:advanced', onYearAdvanced);
      socket.off('year:ready_status', onReadyStatus);
      socket.off('game:over', onGameOver);
    };
  }, []);

  useEffect(() => {
    if (player.sessionId) return;
    if (timeRemaining > 0) return;
    if (showYearEndModal || waiting) return;
    const timer = setTimeout(() => {
      if ([3, 5].includes(globalYear)) setNavigateToRefusal(true);
      else setShowYearEndModal(true);
    }, 0);
    return () => clearTimeout(timer);
  }, [timeRemaining, player.sessionId, showYearEndModal, waiting, globalYear, setNavigateToRefusal]);

  const confirmNextYear = () => {
    if (player.sessionId && !getSocket()?.connected) return;
    setShowYearEndModal(false);
    const socket = getSocket();
    const isOnline = !!(socket?.connected && player.sessionId);
    if (isOnline) {
      setWaiting(true);
      setReadyCount(0);
      socket.emit('year:ready', { year: globalYear }, (res) => {
        if (res) { setReadyCount(res.readyCount); setTotalCount(res.totalCount); }
      });
    } else {
      const nextYear = globalYear + 1;
      resetEventCardsForNewYear(nextYear);
      applyYearTransitionForAllLUs(globalYear);
      onComplete();
      setTimeout(() => advanceToNextYear(), 0);
    }
  };


  const ownedCells = Object.values(gridCells.owned).map(c => ({
    id: c.cellRef, cellRef: c.cellRef,
    name: c.name?.replace(c.cellRef, displayCellRef(c.cellRef)) || ('Участок ' + displayCellRef(c.cellRef)),
    auctionPrice: c.auctionPrice || 0,
  }));

  const fieldWorkUI = fieldWork.ui?.year === globalYear ? fieldWork.ui : {};
  const preferredLUId = fieldWorkUI.activeLUId || currentLUProp?.id || currentLUProp?.cellRef;
  const activeLU = ownedCells.find(l => l.cellRef === preferredLUId) || ownedCells[0] || null;
  const activeLUId = activeLU?.cellRef || null;
  const setActiveLUId = (id) => setFieldWorkUI({ activeLUId: id, pendingSelection: null });
  const luId = activeLU?.cellRef || null;

  const researchProg = luId ? (research.progressByLU[luId] || null) : null;
  const evScore = luId ? (events.lineScores?.[luId] ?? 0) : 0;

  const getAvailableBlocks = cellRef => {
    const progress = research.progressByLU[cellRef];
    if (!progress) return [];
    const chosenColThisYear = progress.columnsByYear?.[globalYear];
    const mobThisYear = progress.mobilizedColumnsByYear?.[globalYear] || [];
    const saved = fieldWork.selectionsByLU[cellRef]?.selectionsByYear?.[globalYear];
    const legacy = isLegacy5GsSelection(saved);
    const available = mobThisYear.length > 0
      ? FIELD_WORK_BLOCKS.filter(b => mobThisYear.includes(b.mobWorkId))
      : chosenColThisYear ? FIELD_WORK_BLOCKS.filter(b => b.mobWorkId === chosenColThisYear) : [];
    return legacy ? available.map(b => b.mobWorkId === 'drilling_5gs' ? LEGACY_5GS_BLOCK : b) : available;
  };
  const avail = evScore < 0 || !luId ? [] : getAvailableBlocks(luId);


  const getYearSelections = useCallback((id, year) => {
    const work = fieldWork.selectionsByLU[id];
    return work?.draftSelectionsByYear?.[year] || work?.selectionsByYear?.[year] || {};
  }, [fieldWork.selectionsByLU]);

  const selections = getYearSelections(luId, globalYear);
  const pendingSelection = fieldWorkUI.pendingSelection?.luId === luId
    && selections[fieldWorkUI.pendingSelection.cardId] == null
    ? fieldWorkUI.pendingSelection : null;
  const setPendingSelection = (selection) => setFieldWorkUI({
    pendingSelection: selection ? { ...selection, luId } : null,
  });


  const tc = calculateTotalCost(selections, avail);
  const totCards = avail.reduce((s, b) => s + b.cards.length, 0);
  const selCards = Object.keys(selections).filter(k => avail.some(b => b.cards.some(c => c.cardId === k))).length;
  const canAfford = player.budget >= tc;

  const buildDetailedSelections = (sel, blocks) => {
    const details = [];
    blocks.forEach(block => {
      block.cards.forEach(card => {
        const chosenRank = sel[card.cardId];
        const chosen = chosenRank != null
          ? card.options.find(o => o.rank === chosenRank)
          : null;
        details.push({
          blockId:      block.blockId,
          blockTitle:   block.title,
          groupColor:   block.groupColor,
          mobWorkId:    block.mobWorkId,
          cardId:       card.cardId,
          cardTitle:    card.cardTitle,
          cardDescription: card.cardDescription ?? null,
          chosenRank:   chosenRank ?? null,
          chosenParam:  chosen?.param  ?? null,
          cost:         chosen?.cost   ?? 0,
          skipped:      chosenRank == null,
          allOptions:   card.options.map(o => ({ rank: o.rank, param: o.param, cost: o.cost })),
        });
      });
    });
    return details;
  };

  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const autoSave = (confirmedSelections) => {
    if (savingRef.current || !luId) return;
    const cost = calculateTotalCost(confirmedSelections, avail);
    const commit = serverBudget => {
      useGameStore.setState(st => {
        const prev = st.fieldWork.selectionsByLU[luId] || {};
        const previousCost = calculateTotalCost(prev.selectionsByYear?.[globalYear] || {}, avail);
        const change = cost - previousCost;
        const qualityScore = calculateQualityScore(confirmedSelections, avail);
        const avgRank = calcAvgRank(confirmedSelections, avail);
        return {
          player: { ...st.player, budget: serverBudget ?? st.player.budget - change },
          fieldWork: {
            ...st.fieldWork,
            totalSpent: (st.fieldWork.totalSpent || 0) + change,
            totalSpentByYear: {
              ...st.fieldWork.totalSpentByYear,
              [globalYear]: (st.fieldWork.totalSpentByYear?.[globalYear] || 0) + change,
            },
            selectionsByLU: {
              ...st.fieldWork.selectionsByLU,
              [luId]: {
                ...prev,
                selectionsByYear: { ...(prev.selectionsByYear || {}), [globalYear]: confirmedSelections },
                totalCost: cost, qualityScore, avgRank,
                metaByYear: { ...(prev.metaByYear || {}), [globalYear]: { totalCost: cost, qualityScore, avgRank } },
              },
            },
          },
        };
      });
      setSaveError('');
      setSavedToast(true);
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(() => setSavedToast(false), 2500);
    };

    if (!player.sessionId) { commit(null); return; }
    const socket = getSocket();
    if (!socket?.connected) {
      setSaveError('Выбор сохранён на устройстве. Повторите сохранение после восстановления связи.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setSaveError('');
    socket.timeout(10000).emit('fieldwork:save', {
      luId, year: globalYear,
      data: {
        selections: buildDetailedSelections(confirmedSelections, avail),
        selectionsRaw: confirmedSelections,
        totalCost: cost,
        qualityScore: calculateQualityScore(confirmedSelections, avail),
        avgRank: calcAvgRank(confirmedSelections, avail),
        availableBlocks: avail.map(b => b.blockId),
        completed: true,
      },
    }, (error, response) => {
      savingRef.current = false;
      setSaving(false);
      if (error || !response?.ok) {
        if (['NOT_OWNED', 'SINGLE_PLOT_REQUIRED'].includes(response?.error)) {
          socket.emit('request_full_state');
          setSaveError('Участок недоступен. Обновляем карту команды.');
          return;
        }
        setSaveError('Не удалось подтвердить полевые работы. Выбор сохранён; повторите попытку.');
        return;
      }
      const current = useGameStore.getState();
      if (current.globalTimer.currentYear !== globalYear || !current.gridCells.owned[luId]) return;
      commit(response.newBudget);
    });
  };

  useEffect(() => {
    if (!player.sessionId || connectionStatus !== 'connected') return;
    const drafts = Object.entries(fieldWork.selectionsByLU).flatMap(([cellRef, work]) => {
      if (!gridCells.owned[cellRef]) return [];
      const draft = work?.draftSelectionsByYear?.[globalYear];
      const blocks = getAvailableBlocks(cellRef);
      return draft && Object.keys(draft).length && !work?.selectionsByYear?.[globalYear]
        && blocks.length && !areFieldWorkCardsComplete(draft, blocks)
        ? [{ cellRef, draft, blocks }] : [];
    });
    if (!drafts.length) return;
    const timer = setTimeout(() => {
      const socket = getSocket();
      if (!socket?.connected) return;
      drafts.forEach(({ cellRef, draft, blocks }) => {
        socket.timeout(5000).emit('fieldwork:save', {
          luId: cellRef, year: globalYear,
          data: {
            selections: buildDetailedSelections(draft, blocks),
            selectionsRaw: draft,
            completed: false,
          },
        }, (error, response) => {
          if (error || !response?.ok) console.warn('fieldwork draft save failed:', response?.error);
        });
      });
    }, 150);
    return () => clearTimeout(timer);
  }, [fieldWork.selectionsByLU, research.progressByLU, connectionStatus, globalYear, player.sessionId, gridCells.owned]);

  const getStatus = (cellRef) => {
    const p = research.progressByLU[cellRef];
    const sc = events.lineScores?.[cellRef] ?? 0;
    const yearSel = fieldWork.selectionsByLU[cellRef]?.selectionsByYear?.[globalYear];
    if (sc < 0) return 'failed';
    const blocks = getAvailableBlocks(cellRef);
    if (areFieldWorkCardsComplete(yearSel, blocks)) return 'done';
    if (!p || !(p.mobilizedColumns?.length)) return 'noResearch';
    return 'ready';
  };

  const allFieldWorkDone = ownedCells.every(lu => getStatus(lu.cellRef) !== 'ready');
  const doneLUs = ownedCells.filter(lu => getStatus(lu.cellRef) === 'done').length;

  // ЛУ считается «есть реальная работа» только если статус ready И есть блоки для этого года
  const isLUWorkable = (cellRef) => {
    if (getStatus(cellRef) !== 'ready') return false;
    const sc = events.lineScores?.[cellRef] ?? 0;
    return sc >= 0 && getAvailableBlocks(cellRef).length > 0;
  };
  const canProceed = allFieldWorkDone || !ownedCells.some(lu => isLUWorkable(lu.cellRef));
  const isLocked = luId ? getStatus(luId) === 'done' : false;

  useEffect(() => {
    if (connectionStatus !== 'connected' || !luId || isLocked
        || !areFieldWorkCardsComplete(selections, avail)) return;
    const timer = setTimeout(() => autoSave(selections), 0);
    return () => clearTimeout(timer);
  }, [connectionStatus, luId, globalYear, fieldWork.selectionsByLU]);

  const handleBack = useCallback(() => {
    if (onBack) onBack();
    else console.warn('onBack callback not provided');
  }, [onBack]);

  const [shuffledOptions] = useState(() => {
    const map = {};
    FIELD_WORK_BLOCKS.forEach(block => {
      block.cards.forEach(card => {
        const a = [...card.options];
        for (let i = a.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [a[i], a[j]] = [a[j], a[i]];
        }
        map[card.cardId] = a;
      });
    });
    return map;
  });

  const totalSpent =
    Object.values(research.progressByLU).reduce((s, p) => s + (p.totalSpent || 0), 0) +
    (fieldWork.totalSpent || 0) +
    (events.totalMoneySpent || 0) +
    (licenseUnits?.owned ?? []).reduce((s, lu) => s + (lu.cost || 0), 0) +
    Object.values(gridCells?.owned ?? {}).reduce((s, c) => s + (c.auctionPrice || 0), 0);



  return (
    <div className={styles.panel}>
      <div className={styles.researchMapControls}>
        <button className={`${styles.researchControlBtn} ${styles.researchBackBtn}`} onClick={handleBack}>
          ← Назад
        </button>
        <button className={`${styles.researchControlBtn} ${styles.researchBackBtn}`} onClick={onMenu}>
          В меню
        </button>
        <button
          className={`${styles.researchControlBtn} ${styles.researchNextBtn}`}
          onClick={onComplete}
          disabled={!canProceed}
          title={!canProceed ? 'Завершите полевые работы на всех участках' : undefined}
        >
          Далее — К результатам
        </button>
      </div>

      <GlobalTimer />

      <div className={styles.luSection}>
        <div className={styles.luSectionLabel}>
          Шаг 1. Выберите участок:
          <span className={styles.progressBadge}>{doneLUs} / {ownedCells.length} ЛУ завершено</span>
        </div>
        <div className={styles.luCardsRow}>
          {ownedCells.map(lu => {
            const status = getStatus(lu.cellRef);
            const isActive = lu.cellRef === activeLUId;
            const fw = fieldWork.selectionsByLU[lu.cellRef];
            const score = events.lineScores?.[lu.cellRef] ?? 0;
            const mob = (research.progressByLU[lu.cellRef]?.mobilizedColumnsByYear?.[globalYear] || []).length
              || (research.progressByLU[lu.cellRef]?.mobilizedColumns || []).length;
            const yearMeta = fw?.metaByYear?.[globalYear];
            return (
              <div key={lu.cellRef} onClick={() => setActiveLUId(lu.cellRef)}
                className={[styles.luCard, isActive ? styles.luCardActive : '', styles['luSt_' + status]].join(' ')}>
                <div className={styles.luCardRef}>{displayCellRef(lu.cellRef)}</div>
                <div className={styles.luCardName}>{lu.name}</div>
                <div className={styles.luCardMeta}>
                  {mob > 0 && <span className={styles.metaMob}>{mob} НИР</span>}
                  {score !== 0 && (
                    <span className={[styles.metaScore, score >= 0 ? styles.metaPos : styles.metaNeg].join(' ')}>
                      {score >= 0 ? '+' : ''}{score}
                    </span>
                  )}
                  {yearMeta?.totalCost > 0 && <span className={styles.metaCost}>{yearMeta.totalCost} млн</span>}
                </div>
                {status === 'ready' && (() => {
                  const yearSel = fieldWork.selectionsByLU[lu.cellRef]?.draftSelectionsByYear?.[globalYear]
                    || fieldWork.selectionsByLU[lu.cellRef]?.selectionsByYear?.[globalYear];
                  const selCount = yearSel ? Object.keys(yearSel).length : 0;
                  return selCount > 0
                    ? <div className={styles.cardCountBadge}>{selCount} карт. выбрано</div>
                    : null;
                })()}
                <div className={styles.luCardStatus}>{ST_TXT[status]}</div>
              </div>
            );
          })}
        </div>

        <BudgetBar
          budget={player.budget}
          spent={totalSpent}
          phaseSpent={fieldWork.totalSpentByYear?.[globalYear] || 0}
          theme="dark"
        />

        {activeLU && (
          <div className={styles.statsRow}>
            <div className={styles.stat}>
              <span className={styles.statLbl}>Карточки</span>
              <span className={styles.statVal}>{selCards} из {totCards}</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statLbl}>Стоимость</span>
              <span className={[styles.statVal, canAfford ? styles.ok : styles.fail].join(' ')}>{tc} млн руб.</span>
            </div>
            {isLocked && <div className={styles.lockedBadge}>✓ Работы сохранены</div>}
          </div>
        )}
      </div>

      <div className={styles.fieldArea}>
        {!activeLU ? (
          <div className={styles.emptyMsg}>Выберите участок выше</div>
        ) : avail.length === 0 ? (
          evScore < 0 ? (
            <div className={styles.emptyMsg}>
              Провал в зоне событий (счёт {evScore}) — полевые работы недоступны для участка {displayCellRef(activeLU.cellRef)}
            </div>
          ) : !researchProg || !(researchProg.mobilizedColumns?.length) ? (
            <div className={styles.emptyStateNoResearch}>
              <div className={styles.emptyStateIcon}>🔬</div>
              <div className={styles.emptyStateTitle}>Нет научных исследований</div>

            </div>
          ) : (
            <div className={styles.emptyMsg}>
              Нет доступных блоков работ для года {globalYear}
            </div>
          )
        ) : (
          avail.map(block => (
            <div key={block.blockId} className={[styles.blockCol, styles['grp_' + block.groupColor]].join(' ')}>
              <div className={styles.blockHead}>
                <div className={[styles.blockDot, styles['dotClr_' + block.groupColor]].join(' ')} />
                <div className={styles.blockHeadText}>
                  <span className={styles.blockName}>{block.title}</span>
                  <span className={styles.blockGrpLbl}>{GRP_LBL[block.groupColor]}</span>
                </div>
              </div>
              <div className={styles.blockCards}>
                {block.cards.map(card => {
                  const chosen = selections[card.cardId];
                  const cardLocked = isLocked || chosen != null;
                  return (
                    <div key={card.cardId}
                      className={[styles.card, styles['cardGrp_' + block.groupColor], chosen ? styles.cardHasSel : styles.cardNoSel, cardLocked ? styles.cardConfirmed : ''].join(' ')}>
                      <div className={styles.cardTitle}>
                        {card.cardTitle}
                        {cardLocked && <span className={styles.cardLockedMark}>✓ выбрано</span>}
                      </div>
                      {card.cardDescription && <div style={{ color: '#64748b', fontSize: '0.78rem', margin: '0 0 0.55rem' }}>{card.cardDescription}</div>}
                      <div className={styles.cardOpts}>
                        {(shuffledOptions[card.cardId] || card.options).map(opt => {
                          const cardLocked = isLocked || chosen != null;
                          return (
                            <button key={opt.rank}
                              className={[styles.optBtn, chosen === opt.rank ? styles.optSel : '', cardLocked ? styles.optLocked : ''].join(' ')}
                              onClick={() => !cardLocked && setPendingSelection({ cardId: card.cardId, rank: opt.rank, param: opt.param, cost: opt.cost, cardTitle: card.cardTitle })}
                              disabled={cardLocked}>
                              <div className={styles.optDescBlock}>
                                <div className={styles.optDesc}>{opt.param}</div>
                              </div>
                              <div className={styles.optCostBadge}>
                                {opt.cost > 0 ? opt.cost + ' млн' : 'Бесплатно'}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {activeLU && avail.length > 0 && (
        <div className={styles.bottomBar}>
          <div className={styles.bottomInfo}>
            {!canAfford && <span className={styles.warnRed}>Недостаточно бюджета — </span>}
            {canAfford && selCards < totCards && (
              <span className={styles.warnOrange}>
                {selCards === 0 ? 'Выберите работу по каждой карточке — ' : `Осталось ${totCards - selCards} карточки без выбора — `}
              </span>
            )}
            Выбрано {selCards} из {totCards} карточек
          </div>
        </div>
      )}

      {savedToast && (
        <div className={styles.savedToast}>Работы сохранены</div>
      )}
      {activeLU && totCards > 0 && selCards === totCards && !isLocked && (
        <div className={styles.bottomBar}>
          <button type="button" className={styles.modalConfirmBtn} onClick={() => autoSave(selections)} disabled={saving}>
            {saving ? 'Сохраняем...' : 'Сохранить выбранные работы'}
          </button>
          {saveError && <span role="alert" style={{ color: '#c62828' }}>{saveError}</span>}
        </div>
      )}

      {showYearEndModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 3000 }}>
          <div style={{ background: '#fff', borderRadius: 12, padding: '2.5rem', maxWidth: 480, width: '90%', boxShadow: '0 10px 40px rgba(0,0,0,0.3)' }}>
            <h3 style={{ textAlign: 'center', color: '#2e7d32', marginBottom: '1rem', fontSize: '1.4rem' }}>
              {isLastYear ? 'Завершить игру?' : `Завершить год ${globalYear}?`}
            </h3>
            <p style={{ textAlign: 'center', color: '#555', marginBottom: '1.5rem' }}>
              {isLastYear
                ? 'Это последний год. После подтверждения игра завершится.'
                : `Время вышло. Переходим к году ${globalYear + 1}.`}
            </p>
            <div style={{ display: 'flex', gap: '1rem' }}>
              <button onClick={confirmNextYear} style={{ flex: 1, padding: '1rem', background: isLastYear ? '#c62828' : '#2fa394', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: '1.1rem', cursor: 'pointer' }}>
                {isLastYear ? 'Завершить игру' : `Перейти к году ${globalYear + 1}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {waiting && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.82)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 4000 }}>
          <div style={{ background: '#fff', borderRadius: 16, padding: '2.5rem', maxWidth: 480, width: '90%', boxShadow: '0 10px 50px rgba(0,0,0,0.4)', textAlign: 'center' }}>
            <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>⏳</div>
            <h3 style={{ color: '#2e7d32', marginBottom: '0.5rem', fontSize: '1.4rem' }}>
              {isLastYear ? 'Ожидание завершения игры' : 'Готовность команд'}
            </h3>
            <p style={{ color: '#666', marginBottom: '1.5rem' }}>Переход произойдёт по общему таймеру или по команде администратора</p>
            <div style={{ background: '#f0f0f0', borderRadius: 8, height: 12, marginBottom: '1rem', overflow: 'hidden' }}>
              <div style={{ width: `${(readyCount / Math.max(totalCount, 1)) * 100}%`, height: '100%', background: '#2fa394', borderRadius: 8, transition: 'width 0.4s ease' }} />
            </div>
            <div style={{ fontSize: '1.1rem', fontWeight: 700, color: '#333' }}>
              {readyCount} / {totalCount} команд готовы
            </div>
            <p style={{ marginTop: '1rem', fontSize: '0.8rem', color: '#aaa' }}><WaitingTimer /></p>
          </div>
        </div>
      )}

      {pendingSelection && (
        <div className={styles.modalOverlay} onClick={() => setPendingSelection(null)}>
          <div className={styles.modalCard} onClick={e => e.stopPropagation()}>
            <div className={styles.modalTitle}>Подтвердить выбор работы?</div>
            <div className={styles.modalBody}>
              <div className={styles.modalRow}>
                <span className={styles.modalLbl}>Карточка</span>
                <span className={styles.modalVal}>{pendingSelection.cardTitle}</span>
              </div>
              <div className={styles.modalRow}>
                <span className={styles.modalLbl}>Работа</span>
                <span className={styles.modalVal}>{pendingSelection.param}</span>
              </div>
              <div className={styles.modalRow}>
                <span className={styles.modalLbl}>Стоимость</span>
                <span className={styles.modalVal}>
                  {pendingSelection.cost > 0 ? `${pendingSelection.cost} млн руб.` : 'Бесплатно'}
                </span>
              </div>
            </div>
            <div className={styles.modalWarn}>
              После подтверждения изменить выбор по этой карточке нельзя
            </div>
            <div className={styles.modalActions}>
              <button className={styles.modalCancelBtn} onClick={() => setPendingSelection(null)}>
                Отмена
              </button>
              <button className={styles.modalConfirmBtn} onClick={() => {
                const newSelections = {
                  ...Object.fromEntries(Object.entries(selections).filter(([id]) =>
                    !LEGACY_5GS_BLOCK.cards.some(card => card.cardId === id))),
                  [pendingSelection.cardId]: pendingSelection.rank,
                };
                useGameStore.setState(st => {
                  const prev = st.fieldWork.selectionsByLU[luId] || {};
                  return { fieldWork: {
                    ...st.fieldWork,
                    selectionsByLU: {
                      ...st.fieldWork.selectionsByLU,
                      [luId]: {
                        ...prev,
                        draftSelectionsByYear: {
                          ...(prev.draftSelectionsByYear || {}),
                          [globalYear]: newSelections,
                        },
                      },
                    },
                  } };
                });
                setPendingSelection(null);
                if (areFieldWorkCardsComplete(newSelections, avail)) {
                  autoSave(newSelections);
                }
              }}>
                Да, подтвердить
              </button>
            </div>
          </div>
        </div>
      )}
      <FieldWorkPanelTour globalYear={globalYear} onDone={() => {}} />
    </div>
  );
};

export default FieldWorkPanel;
