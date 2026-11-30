import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Check,
  Crosshair,
  Crown,
  Diamond,
  Hammer,
  Info,
  KeyRound,
  LogOut,
  Move,
  Plus,
  Radio,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Swords,
  Target,
  UserCheck,
  UserRound,
  Users,
  Vault,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { getPlayerAvatar } from '../game/avatars';
import { soundEngine } from '../game/audio';
import { isGuestAccount, multiplayerClient, PingStatus } from '../game/multiplayerClient';
import {
  BrMapId,
  CharacterConfig,
  GameVariant,
  GladiadoresFormat,
  MatchMode,
  PlayerProfile,
  getRankInfo,
} from '../game/types';
import {
  FriendEntry,
  PartyInvitePayload,
  PartyState,
  PublicPlayerAccount,
} from '../shared/multiplayerTypes';
import { IconCoinSvg, RankEmblemSvg } from './HudIcons';
import { NetworkPingBadge } from './NetworkPingBadge';
import { VoiceChatHudWidget } from './VoiceChatHudWidget';

interface LobbyScreenProps {
  profile: PlayerProfile;
  character: CharacterConfig;
  brMapId: BrMapId;
  gameVariant: GameVariant;
  gladiadoresFormat: GladiadoresFormat;
  gladiadoresTargetRounds: number;
  matchMode: MatchMode;
  isRanked: boolean;
  autoFillBots: boolean;
  account: PublicPlayerAccount | null;
  party: PartyState | null;
  invites: PartyInvitePayload[];
  onChangeGameVariant: (variant: GameVariant) => void;
  onChangeGladiadoresFormat: (format: GladiadoresFormat) => void;
  onChangeMatchMode: (mode: MatchMode) => void;
  onChangeRanked: (ranked: boolean) => void;
  onChangeAutoFillBots: (fill: boolean) => void;
  muted: boolean;
  onToggleMute: () => void;
  onStartMatch: () => void;
  onQuickTraining: () => void;
  onOpenMyProfile: () => void;
  onInspectPlayer: (accountId: number) => void;
  onOpenCharacter: () => void;
  onOpenVault: () => void;
  onOpenArsenal: () => void;
  onOpenRankModal: () => void;
  onOpenSettings: () => void;
  onOpenHudEditor: () => void;
  onOpenCredits: () => void;
  onOpenAuth: () => void;
  onOpenFriends: () => void;
  onOpenModeSelect: () => void;
  onRespondInvite: (inviteId: string, accept: boolean) => void;
  onKickMember: (accountId: number) => void;
  onLeaveParty: () => void;
  onBackToMenu: () => void;
  isSearchingMatch: boolean;
  searchElapsedSec: number;
  searchingPlayersCount: number;
  onCancelSearch: () => void;
  onOpenSearchingPlayers: () => void;
  onOpenMapEditor?: () => void;
}

const HEX_CLIP = 'polygon(50% 0%, 95% 25%, 95% 75%, 50% 100%, 5% 75%, 5% 25%)';

const TeamSilhouetteIcon: React.FC<{
  kind: 'solo' | 'duo' | 'squad';
  className?: string;
}> = ({ kind, className = 'w-7 h-7' }) => {
  if (kind === 'solo') {
    return (
      <svg viewBox="0 0 40 36" className={className} fill="currentColor" aria-hidden="true">
        <circle cx="20" cy="8.5" r="3.6" />
        <path d="M14.2 14.2c0-1.5 1.3-2.5 3.1-2.5h5.4c1.8 0 3.1 1 3.1 2.5l1.1 7.6h-2.5l-.6 10.7h-2.7l-1.1-7.4-1.1 7.4h-2.7l-.6-10.7h-2.5l1.1-7.6z" />
        <path d="M25.5 15.2l5.2 2.4-.7 1.4-4.7-1.9z" />
      </svg>
    );
  }
  if (kind === 'duo') {
    return (
      <svg viewBox="0 0 44 36" className={className} fill="currentColor" aria-hidden="true">
        <circle cx="15" cy="9" r="3.2" />
        <path d="M10.2 14.2c0-1.3 1.1-2.2 2.6-2.2h4.4c1.5 0 2.6.9 2.6 2.2l.8 7h-2.1l-.5 9.8h-2.3l-.7-6.5-.7 6.5H12l-.5-9.8H9.4l.8-7z" />
        <circle cx="28.5" cy="8.5" r="3.3" />
        <path d="M23.5 14c0-1.4 1.1-2.3 2.7-2.3h4.6c1.6 0 2.7.9 2.7 2.3l.9 7.2h-2.2l-.5 9.8h-2.4l-.8-6.6-.8 6.6h-2.4l-.5-9.8h-2.2l.9-7.2z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 52 36" className={className} fill="currentColor" aria-hidden="true">
      <circle cx="11" cy="11" r="2.6" />
      <path d="M7.3 15.4c0-1.1.9-1.9 2.1-1.9h3.2c1.2 0 2.1.8 2.1 1.9l.6 5.8h-1.6l-.4 8.2h-1.9l-.4-5.2-.4 5.2H8.7l-.4-8.2H6.7l.6-5.8z" />
      <circle cx="41" cy="11" r="2.6" />
      <path d="M37.3 15.4c0-1.1.9-1.9 2.1-1.9h3.2c1.2 0 2.1.8 2.1 1.9l.6 5.8h-1.6l-.4 8.2h-1.9l-.4-5.2-.4 5.2h-1.9l-.4-8.2h-1.6l.6-5.8z" />
      <circle cx="21" cy="9" r="3" />
      <path d="M16.6 13.8c0-1.3 1-2.1 2.4-2.1h4c1.4 0 2.4.8 2.4 2.1l.7 6.8h-2l-.4 9.2h-2.1l-.6-6.2-.6 6.2h-2.1l-.4-9.2h-2l.7-6.8z" />
      <circle cx="31" cy="9" r="3" />
      <path d="M26.6 13.8c0-1.3 1-2.1 2.4-2.1h4c1.4 0 2.4.8 2.4 2.1l.7 6.8h-2l-.4 9.2h-2.1l-.6-6.2-.6 6.2h-2.1l-.4-9.2h-2l.7-6.8z" />
    </svg>
  );
};

export const LobbyScreen: React.FC<LobbyScreenProps> = ({
  profile,
  character,
  brMapId,
  gameVariant,
  gladiadoresFormat,
  gladiadoresTargetRounds,
  matchMode,
  isRanked,
  autoFillBots,
  account,
  party,
  invites,
  onChangeGameVariant,
  onChangeGladiadoresFormat,
  onChangeMatchMode,
  onChangeRanked,
  onChangeAutoFillBots,
  muted,
  onToggleMute,
  onStartMatch,
  onQuickTraining,
  onOpenMyProfile,
  onInspectPlayer,
  onOpenCharacter,
  onOpenVault,
  onOpenArsenal,
  onOpenRankModal,
  onOpenSettings,
  onOpenHudEditor,
  onOpenCredits,
  onOpenAuth,
  onOpenFriends,
  onOpenModeSelect,
  onRespondInvite,
  onKickMember,
  onLeaveParty,
  onBackToMenu,
  isSearchingMatch,
  searchElapsedSec,
  searchingPlayersCount,
  onCancelSearch,
  onOpenSearchingPlayers,
  onOpenMapEditor,
}) => {
  const [pingInfo, setPingInfo] = useState<PingStatus>(() => multiplayerClient.getPingInfo());
  const [friends, setFriends] = useState<FriendEntry[]>([]);
  const [modeSlideOpen, setModeSlideOpen] = useState(false);
  const [groupMenuOpen, setGroupMenuOpen] = useState(false);
  const [selectedSlotAccountId, setSelectedSlotAccountId] = useState<number | null>(null);
  const [inviteToast, setInviteToast] = useState<string | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      setPingInfo(multiplayerClient.getPingInfo());
    }, 350);
    return () => window.clearInterval(id);
  }, []);

  const refreshFriends = useCallback(async () => {
    if (!account) {
      setFriends([]);
      return;
    }
    try {
      const res = await multiplayerClient.getFriends();
      setFriends(res.friends);
    } catch {
      // ignore transient error
    }
  }, [account]);

  useEffect(() => {
    void refreshFriends();
    if (!account) return;
    const poll = window.setInterval(() => {
      void refreshFriends();
    }, 8000);
    const unsub = multiplayerClient.subscribe((ev) => {
      if (ev.type === 'friends_refresh') {
        void refreshFriends();
      }
    });
    return () => {
      window.clearInterval(poll);
      unsub();
    };
  }, [account, refreshFriends]);

  const rank = getRankInfo(profile.rankPoints);
  const isGuest = isGuestAccount(account);
  const isPartyLeader = !party || !account || party.leaderId === account.id;
  const partyMembers = party?.members ?? [];
  const maxTeamSlots =
    gameVariant === 'gladiadores'
      ? gladiadoresFormat === '2v2'
        ? 2
        : 1
      : matchMode === 'duo'
        ? 2
        : matchMode === 'squad'
          ? 4
          : 1;
  const effectiveMembers =
    partyMembers.length > 0
      ? partyMembers
      : [
          {
            accountId: account?.id ?? -1,
            publicId: account?.publicId ?? 'CONVIDADO',
            nickname: profile.nickname,
            level: profile.level,
            rankPoints: profile.rankPoints,
            avatarId: profile.avatarId ?? character.avatarId ?? 'default',
            character,
            ready: true,
            isLeader: true,
          },
        ];

  const showPodiumSlots =
    (gameVariant === 'gladiadores' && gladiadoresFormat === '2v2') ||
    (gameVariant === 'br' && matchMode !== 'solo');

  const isBrRanked = gameVariant === 'br' && isRanked;
  const isBrClassic = gameVariant === 'br' && !isRanked;

  const handleQuickInviteFriend = async (friend: FriendEntry) => {
    try {
      if (gameVariant === 'br' && matchMode === 'solo' && isPartyLeader) {
        onChangeMatchMode('duo');
      }
      await multiplayerClient.inviteToParty(friend.account.id);
      soundEngine.playUiClick(740);
      setInviteToast(`Convite enviado para ${friend.account.nickname}`);
      window.setTimeout(() => setInviteToast(null), 2600);
    } catch (err) {
      setInviteToast(err instanceof Error ? err.message : 'Indisponível');
      window.setTimeout(() => setInviteToast(null), 2600);
    }
  };

  const handleSendFriendFromSlot = async (publicId: string, nickname: string) => {
    try {
      await multiplayerClient.sendFriendRequest(publicId);
      soundEngine.playUiClick(760);
      setInviteToast(`Pedido de amizade enviado para ${nickname}`);
      void refreshFriends();
    } catch (err) {
      setInviteToast(err instanceof Error ? err.message : 'Não foi possível enviar');
    }
    setSelectedSlotAccountId(null);
    window.setTimeout(() => setInviteToast(null), 2600);
  };

  const sortedFriends = [...friends].sort((a, b) => {
    const score = (p: FriendEntry['presence']) =>
      p === 'lobby' ? 0 : p === 'matchmaking' ? 1 : p === 'in_match' ? 2 : 3;
    return score(a.presence) - score(b.presence);
  });

  const xpProgressPct = Math.min(92, Math.max(12, ((profile.matchesPlayed % 10) + 1) * 9));
  const mapLabel = brMapId === 'bermuda' ? 'Bermuda' : brMapId;

  return (
    <div className="fixed inset-0 z-30 pointer-events-none flex flex-col justify-between p-1.5 sm:p-3 text-white select-none overflow-hidden">
      {/* TOP BAR */}
      <header className="flex items-start justify-between gap-2 shrink-0 min-h-0">
        {/* Top-Left: Clickable Profile Card (avatar + nick + Lv + XP) */}
        <div className="pointer-events-auto flex items-center gap-1.5 sm:gap-2.5 min-w-0 bg-black/45 border border-white/15 px-1.5 py-1 backdrop-blur-[2px]">
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick(680);
              onOpenMyProfile();
            }}
            className="flex items-center gap-1.5 sm:gap-2.5 group cursor-pointer text-left min-w-0"
            title="Abrir Meu Perfil"
          >
            <div
              className="w-9 h-10 sm:w-11 sm:h-12 md:w-12 md:h-14 bg-gradient-to-b from-white/85 via-neutral-300/75 to-neutral-500/80 p-[2px] shrink-0"
              style={{ clipPath: HEX_CLIP }}
            >
              <div
                className="w-full h-full bg-[#131820] overflow-hidden"
                style={{ clipPath: HEX_CLIP }}
              >
                <img
                  src={getPlayerAvatar(profile.avatarId ?? character.avatarId, character.modelId)}
                  alt={character.name}
                  className="w-full h-full object-cover object-top"
                />
              </div>
            </div>

            <div className="min-w-[74px] max-w-[120px] sm:max-w-[170px]">
              <div className="text-xs sm:text-sm font-bold tracking-wide text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)] truncate group-hover:text-amber-300 transition-colors">
                {profile.nickname}
              </div>
              <div className="text-[10px] sm:text-[11px] font-medium text-white/90 drop-shadow leading-tight">
                Lv.{profile.level}
              </div>
              <div className="mt-0.5 sm:mt-1 h-1 sm:h-1.5 w-20 sm:w-28 bg-black/65 border border-white/20 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-cyan-400 to-teal-300"
                  style={{ width: `${xpProgressPct}%` }}
                />
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onOpenAuth();
            }}
            className={`hidden md:flex items-center gap-1 px-2 py-1 border text-[10px] font-bold uppercase tracking-wider cursor-pointer transition-colors shrink-0 whitespace-nowrap ${
              account && !isGuest
                ? 'bg-emerald-950/80 hover:bg-emerald-900 border-emerald-400/55 text-emerald-200'
                : 'bg-black/60 hover:bg-amber-500 hover:text-black border-cyan-300/45 text-cyan-200'
            }`}
            title={
              account && !isGuest
                ? `Conta Google/Nuvem #${account.publicId}`
                : 'Convidado Online · Vincular conta Google'
            }
          >
            {account && !isGuest ? (
              <>
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>#{account.publicId}</span>
              </>
            ) : isGuest && account ? (
              <>
                <UserCheck className="w-3.5 h-3.5 shrink-0" />
                <span>#{account.publicId}</span>
              </>
            ) : (
              <>
                <KeyRound className="w-3.5 h-3.5 shrink-0" />
                <span>ENTRAR</span>
              </>
            )}
          </button>
        </div>

        {/* Top-Center: Gold & Diamonds */}
        <div className="pointer-events-auto flex items-center gap-1.5 sm:gap-2.5 pt-0.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onOpenVault();
            }}
            className="flex items-center bg-[#18222c]/85 hover:bg-[#233240] border border-white/20 px-2.5 sm:px-3.5 py-1 -skew-x-[16deg] shadow-md cursor-pointer transition-colors"
            title="Ouro · Abrir Cofre"
          >
            <div className="skew-x-[16deg] flex items-center gap-1.5 min-w-[44px] sm:min-w-[64px]">
              <IconCoinSvg className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="text-[11px] sm:text-xs font-bold tabular-nums text-white">
                {profile.gold}
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onOpenRankModal();
            }}
            className="flex items-center bg-[#18222c]/85 hover:bg-[#233240] border border-white/20 px-2.5 sm:px-3.5 py-1 -skew-x-[16deg] shadow-md cursor-pointer transition-colors"
            title="Diamantes · Temporada S1"
          >
            <div className="skew-x-[16deg] flex items-center gap-1.5 min-w-[38px] sm:min-w-[56px]">
              <Diamond className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-sky-400 fill-sky-400/50 shrink-0" />
              <span className="text-[11px] sm:text-xs font-bold tabular-nums text-white">
                {profile.gems}
              </span>
            </div>
          </button>
        </div>

        {/* Top-Right: Brand + Utility Icons + Slide-Down Mode Selector */}
        <div className="pointer-events-auto flex flex-col items-end gap-1.5 shrink-0 relative z-40">
          <div className="flex items-center gap-1 sm:gap-2 bg-black/45 border border-white/15 px-2 py-1 backdrop-blur-[2px]">
            <div className="hidden lg:flex items-center gap-1.5 mr-1">
              <NetworkPingBadge
                pingMs={pingInfo.pingMs}
                disconnected={pingInfo.disconnected}
              />
              <VoiceChatHudWidget compact />
            </div>

            <span className="hidden sm:inline text-xs md:text-sm font-black tracking-wider text-white pr-1">
              FREE F<span className="text-amber-400">I</span>RE
            </span>

            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onOpenFriends();
              }}
              title="Amigos Online e Convites"
              className="relative p-1 hover:bg-white/10 text-white hover:text-cyan-300 cursor-pointer transition-colors"
            >
              <Users className="w-4 h-4 sm:w-5 sm:h-5" />
              {invites.length > 0 && (
                <span className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 bg-emerald-400 text-black text-[8px] font-black rounded-full flex items-center justify-center">
                  {invites.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onOpenSettings();
              }}
              title="Configurações e Gráficos"
              className="p-1 hover:rotate-45 text-white hover:text-amber-300 cursor-pointer transition-all"
            >
              <Settings className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>
          </div>

          {/* Unified Mode Selector Bar (Patente + Mode Name/Map + Team Silhouette) + Downward Horizontal Drawer */}
          <div className="relative">
            <div
              className={`flex items-stretch border shadow-2xl overflow-hidden transition-colors ${
                isBrRanked
                  ? 'bg-gradient-to-r from-[#26365e]/95 via-[#2e4786]/95 to-[#203c84]/95 border-white/35'
                  : 'bg-[#111822]/92 border-white/25 border-b-2 border-b-amber-400'
              }`}
            >
              {/* Patente slot — ONLY rendered in Ranked mode; clicking opens RankModal */}
              {isBrRanked && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    soundEngine.playUiClick(760);
                    onOpenRankModal();
                  }}
                  title={`Patente: ${rank.name} (${profile.rankPoints} pts) · Clique para ver patentes`}
                  className="relative px-2 sm:px-2.5 py-1 flex flex-col items-center justify-center bg-black/25 hover:bg-white/10 border-r border-white/20 cursor-pointer transition-colors shrink-0"
                >
                  <RankEmblemSvg
                    color={rank.color}
                    accent={rank.accent}
                    iconUrl={rank.iconUrl}
                    alt={rank.name}
                    className="w-7 h-7 sm:w-8 sm:h-8 drop-shadow"
                  />
                  <span className="-mt-1 px-1 bg-black/75 text-[8px] font-black tracking-wider text-amber-300 leading-tight">
                    S1
                  </span>
                </button>
              )}

              {/* Center Mode & Map label (toggles downward slide drawer) */}
              <button
                type="button"
                disabled={isSearchingMatch}
                onClick={() => {
                  soundEngine.playUiClick(700);
                  setModeSlideOpen((v) => !v);
                }}
                className="min-w-[138px] sm:min-w-[175px] px-2.5 sm:px-3 py-1 sm:py-1.5 flex items-center justify-between gap-2 hover:bg-white/10 disabled:opacity-60 cursor-pointer transition-colors text-left"
                title="Abrir ou fechar opções de modo"
              >
                <div className="min-w-0 leading-tight">
                  {gameVariant === 'gladiadores' ? (
                    <>
                      <div className="text-[11px] sm:text-xs font-black uppercase tracking-wide text-white truncate">
                        GLADIADORES
                      </div>
                      <div className="text-[9px] sm:text-[10px] font-medium text-neutral-200 truncate">
                        Arena · {gladiadoresTargetRounds}R
                      </div>
                    </>
                  ) : isBrClassic ? (
                    <>
                      <div className="text-[11px] sm:text-xs font-black uppercase tracking-wide text-white truncate">
                        MODO CLÁSSICO
                      </div>
                      <div className="text-[9px] sm:text-[10px] font-medium text-neutral-200 truncate">
                        {mapLabel}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="text-[11px] sm:text-xs font-black uppercase tracking-wide text-sky-400 truncate">
                        BR RANQUEADO
                      </div>
                      <div className="flex items-center gap-1.5 text-[9px] sm:text-[10px] font-medium text-neutral-100 truncate">
                        <span>{mapLabel}</span>
                        <span className="inline-flex items-center justify-center w-3.5 h-3.5 bg-amber-400 text-black rounded-[2px]">
                          <Crown className="w-2.5 h-2.5" />
                        </span>
                      </div>
                    </>
                  )}
                </div>

                {modeSlideOpen ? (
                  <ChevronUp className="w-4 h-4 text-amber-300 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-amber-300 shrink-0" />
                )}
              </button>

              {/* Right Silhouette Slot (Solo / Duo / Squad or 1v1 / 2v2) */}
              <button
                type="button"
                disabled={isSearchingMatch}
                onClick={() => {
                  soundEngine.playUiClick(700);
                  setModeSlideOpen((v) => !v);
                }}
                title="Alterar equipe e modo"
                className="px-2 sm:px-2.5 py-1 border-l border-white/25 bg-black/20 hover:bg-white/10 disabled:opacity-60 flex items-center justify-center text-white cursor-pointer transition-colors shrink-0"
              >
                <TeamSilhouetteIcon
                  kind={
                    gameVariant === 'gladiadores'
                      ? gladiadoresFormat === '2v2'
                        ? 'duo'
                        : 'solo'
                      : matchMode
                  }
                  className="w-6 h-6 sm:w-7 sm:h-7"
                />
              </button>
            </div>

            {/* Slide-Down Options Drawer (Opens DOWNWARD right below the bar) */}
            <div
              className={`absolute top-full right-0 mt-1 w-[320px] sm:w-[410px] max-w-[calc(100vw-16px)] bg-[#0c0f15]/96 border border-white/25 shadow-2xl transition-all duration-200 origin-top z-50 ${
                modeSlideOpen
                  ? 'max-h-[340px] opacity-100 translate-y-0 pointer-events-auto'
                  : 'max-h-0 opacity-0 -translate-y-2 pointer-events-none overflow-hidden border-transparent'
              }`}
            >
              <div className="p-2.5 space-y-2 text-xs">
                {/* Top Row: Auto-formação checkbox + Detalhes + Close */}
                <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-1.5">
                  {gameVariant === 'br' ? (
                    <button
                      type="button"
                      disabled={!isPartyLeader}
                      onClick={() => {
                        soundEngine.playUiClick(660);
                        onChangeAutoFillBots(!autoFillBots);
                      }}
                      className="flex items-center gap-2 text-[11px] font-bold text-neutral-200 hover:text-white cursor-pointer disabled:opacity-50"
                    >
                      <span
                        className={`w-4 h-4 border flex items-center justify-center transition-colors ${
                          autoFillBots
                            ? 'bg-amber-400 border-amber-300 text-black'
                            : 'bg-black/60 border-neutral-500 text-transparent'
                        }`}
                      >
                        <Check className="w-3 h-3 stroke-[3]" />
                      </span>
                      <span>Auto-formação</span>
                    </button>
                  ) : (
                    <span className="text-[10px] font-black uppercase tracking-wider text-amber-300">
                      DUELO {gladiadoresFormat.toUpperCase()} · {gladiadoresTargetRounds}R
                    </span>
                  )}

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setModeSlideOpen(false);
                        onOpenModeSelect();
                      }}
                      className="text-[9px] font-black uppercase text-amber-300 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      <span>Detalhes</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setModeSlideOpen(false)}
                      className="p-0.5 hover:bg-white/10 text-neutral-300 cursor-pointer"
                      aria-label="Fechar opções de modo"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Horizontal Team Formation Row (Solo | Duo | Squad or 1v1 | 2v2) */}
                <div
                  className={`grid gap-1.5 ${
                    gameVariant === 'gladiadores' ? 'grid-cols-2' : 'grid-cols-3'
                  }`}
                >
                  {gameVariant === 'gladiadores'
                    ? (
                        [
                          { id: '1v1' as GladiadoresFormat, label: '1v1', icon: 'solo' as const },
                          { id: '2v2' as GladiadoresFormat, label: '2v2', icon: 'duo' as const },
                        ]
                      ).map((fmt) => {
                        const active = gladiadoresFormat === fmt.id;
                        return (
                          <button
                            key={fmt.id}
                            type="button"
                            disabled={!isPartyLeader}
                            onClick={() => {
                              soundEngine.playUiClick(700);
                              onChangeGladiadoresFormat(fmt.id);
                            }}
                            className={`relative py-2 px-1 flex flex-col items-center justify-center gap-1 border transition-colors cursor-pointer disabled:opacity-50 ${
                              active
                                ? 'bg-[#191d26] border-amber-400 text-white'
                                : 'bg-[#1b1f27]/85 hover:bg-[#242934] border-white/10 text-neutral-200'
                            }`}
                          >
                            <TeamSilhouetteIcon kind={fmt.icon} className="w-8 h-7" />
                            <span className="text-[11px] font-bold">{fmt.label}</span>
                            {active && (
                              <span
                                className="absolute bottom-0 right-0 w-4 h-4 bg-amber-400 text-black flex items-end justify-end p-[1px]"
                                style={{ clipPath: 'polygon(100% 0, 100% 100%, 0 100%)' }}
                              >
                                <Check className="w-2.5 h-2.5 stroke-[3]" />
                              </span>
                            )}
                          </button>
                        );
                      })
                    : (
                        [
                          { id: 'solo' as MatchMode, label: 'Solo' },
                          { id: 'duo' as MatchMode, label: 'Duo' },
                          { id: 'squad' as MatchMode, label: 'Squad' },
                        ]
                      ).map((m) => {
                        const active = matchMode === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            disabled={!isPartyLeader}
                            onClick={() => {
                              soundEngine.playUiClick(700);
                              onChangeMatchMode(m.id);
                            }}
                            className={`relative py-2 px-1 flex flex-col items-center justify-center gap-1 border transition-colors cursor-pointer disabled:opacity-50 ${
                              active
                                ? 'bg-[#191d26] border-amber-400 text-white'
                                : 'bg-[#1b1f27]/85 hover:bg-[#242934] border-white/10 text-neutral-200'
                            }`}
                          >
                            <TeamSilhouetteIcon kind={m.id} className="w-9 h-7" />
                            <span className="text-[11px] font-bold">{m.label}</span>
                            {active && (
                              <span
                                className="absolute bottom-0 right-0 w-4 h-4 bg-amber-400 text-black flex items-end justify-end p-[1px]"
                                style={{ clipPath: 'polygon(100% 0, 100% 100%, 0 100%)' }}
                              >
                                <Check className="w-2.5 h-2.5 stroke-[3]" />
                              </span>
                            )}
                          </button>
                        );
                      })}
                </div>

                {/* Horizontal Modes Strip (Clássico | BR Ranqueado + Patente | Gladiadores | Treino) */}
                <div className="pt-1.5 border-t border-white/10 space-y-1.5">
                  <div className="flex items-center justify-between text-[9px] font-black uppercase tracking-wider text-neutral-400">
                    <span>MODOS ({mapLabel})</span>
                    {isBrRanked && (
                      <button
                        type="button"
                        onClick={() => {
                          setModeSlideOpen(false);
                          onOpenRankModal();
                        }}
                        className="text-sky-400 hover:underline cursor-pointer"
                      >
                        VER PATENTES →
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-4 gap-1.5">
                    <button
                      type="button"
                      disabled={!isPartyLeader}
                      onClick={() => {
                        soundEngine.playUiClick(720);
                        onChangeGameVariant('br');
                        onChangeRanked(false);
                      }}
                      className={`relative py-2 px-1 border flex flex-col items-center justify-center gap-1 text-center cursor-pointer disabled:opacity-50 ${
                        isBrClassic
                          ? 'bg-[#1c222d] border-amber-400 text-white'
                          : 'bg-[#171b23] hover:bg-[#222834] border-white/10 text-neutral-200'
                      }`}
                    >
                      <ShieldCheck className="w-5 h-5 text-amber-300 shrink-0" />
                      <div className="text-[9px] font-black uppercase leading-tight text-white">
                        CLÁSSICO
                      </div>
                      {isBrClassic && (
                        <span
                          className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-amber-400 text-black flex items-end justify-end p-[1px]"
                          style={{ clipPath: 'polygon(100% 0, 100% 100%, 0 100%)' }}
                        >
                          <Check className="w-2 h-2 stroke-[3]" />
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={!isPartyLeader}
                      onClick={() => {
                        soundEngine.playUiClick(740);
                        onChangeGameVariant('br');
                        onChangeRanked(true);
                      }}
                      className={`relative py-2 px-1 border flex flex-col items-center justify-center gap-1 text-center cursor-pointer disabled:opacity-50 ${
                        isBrRanked
                          ? 'bg-gradient-to-b from-[#243563] to-[#1a336b] border-amber-400'
                          : 'bg-[#171b23] hover:bg-[#222834] border-white/10'
                      }`}
                    >
                      <RankEmblemSvg
                        color={rank.color}
                        accent={rank.accent}
                        iconUrl={rank.iconUrl}
                        alt={rank.name}
                        className="w-5 h-5 shrink-0"
                      />
                      <div className="text-[9px] font-black uppercase leading-tight text-sky-400">
                        RANQUEADO
                      </div>
                      {isBrRanked && (
                        <span
                          className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-amber-400 text-black flex items-end justify-end p-[1px]"
                          style={{ clipPath: 'polygon(100% 0, 100% 100%, 0 100%)' }}
                        >
                          <Check className="w-2 h-2 stroke-[3]" />
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={!isPartyLeader}
                      onClick={() => {
                        soundEngine.playUiClick(720);
                        onChangeGameVariant('gladiadores');
                      }}
                      className={`relative py-2 px-1 border flex flex-col items-center justify-center gap-1 text-center cursor-pointer disabled:opacity-50 ${
                        gameVariant === 'gladiadores'
                          ? 'bg-[#1c222d] border-amber-400 text-white'
                          : 'bg-[#171b23] hover:bg-[#222834] border-white/10 text-neutral-200'
                      }`}
                    >
                      <Swords className="w-5 h-5 text-amber-400 shrink-0" />
                      <div className="text-[9px] font-black uppercase leading-tight text-white">
                        GLADIAD.
                      </div>
                      {gameVariant === 'gladiadores' && (
                        <span
                          className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-amber-400 text-black flex items-end justify-end p-[1px]"
                          style={{ clipPath: 'polygon(100% 0, 100% 100%, 0 100%)' }}
                        >
                          <Check className="w-2 h-2 stroke-[3]" />
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playUiClick(700);
                        setModeSlideOpen(false);
                        onQuickTraining();
                      }}
                      className="py-2 px-1 border bg-[#171b23] hover:bg-[#222834] border-white/10 flex flex-col items-center justify-center gap-1 text-center cursor-pointer"
                    >
                      <Target className="w-5 h-5 text-emerald-400 shrink-0" />
                      <div className="text-[9px] font-black uppercase leading-tight text-white">
                        TREINO
                      </div>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* MIDDLE AREA: Clean Left Vertical Menu + Clear Center 3D Stage + Incoming Invites */}
      <div className="flex-1 relative flex items-center justify-between min-h-0 py-1">
        {/* Left Vertical Menu (Classic FF clean strip: Armas, Personagem, Cofre, HUD, Buscar) */}
        <nav className="pointer-events-auto flex flex-col items-start justify-center gap-1.5 sm:gap-2 pl-0.5 sm:pl-1.5 max-h-full overflow-y-auto z-20 shrink-0">
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick(680);
              onOpenArsenal();
            }}
            className="w-[62px] sm:w-[76px] py-1.5 sm:py-2 px-1 bg-black/55 hover:bg-black/80 border border-white/20 hover:border-amber-400 flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors shadow-lg backdrop-blur-[2px]"
            title="Arsenal de Armas"
          >
            <Crosshair className="w-4 h-4 sm:w-5 sm:h-5 text-amber-400" />
            <span className="text-[8px] sm:text-[10px] font-black uppercase tracking-wider text-white">
              ARMAS
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick(680);
              onOpenCharacter();
            }}
            className="w-[62px] sm:w-[76px] py-1.5 sm:py-2 px-1 bg-black/55 hover:bg-black/80 border border-white/20 hover:border-amber-400 flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors shadow-lg backdrop-blur-[2px]"
            title="Escolher Personagem"
          >
            <UserRound className="w-4 h-4 sm:w-5 sm:h-5 text-amber-300" />
            <span className="text-[8px] sm:text-[9px] font-black uppercase tracking-tight text-white">
              PERSONAGEM
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick(680);
              onOpenVault();
            }}
            className="w-[62px] sm:w-[76px] py-1.5 sm:py-2 px-1 bg-black/55 hover:bg-black/80 border border-white/20 hover:border-amber-400 flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors shadow-lg backdrop-blur-[2px]"
            title="Cofre: Skins, Avatar, Mochila & Gelo"
          >
            <Vault className="w-4 h-4 sm:w-5 sm:h-5 text-cyan-300" />
            <span className="text-[8px] sm:text-[10px] font-black uppercase tracking-wider text-white">
              COFRE
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick(680);
              onOpenHudEditor();
            }}
            className="w-[62px] sm:w-[76px] py-1.5 sm:py-2 px-1 bg-black/55 hover:bg-black/80 border border-white/20 hover:border-amber-400 flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors shadow-lg backdrop-blur-[2px]"
            title="Editor de HUD Personalizado"
          >
            <Move className="w-4 h-4 sm:w-5 sm:h-5 text-sky-300" />
            <span className="text-[8px] sm:text-[10px] font-black uppercase tracking-wider text-white">
              HUD
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick(680);
              onOpenSearchingPlayers();
            }}
            className="relative w-[62px] sm:w-[76px] py-1.5 sm:py-2 px-1 bg-black/55 hover:bg-black/80 border border-white/20 hover:border-emerald-400 flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors shadow-lg backdrop-blur-[2px]"
            title="Jogadores Buscando Partida Online"
          >
            <Radio
              className={`w-4 h-4 sm:w-5 sm:h-5 ${
                searchingPlayersCount > 0 ? 'text-emerald-400' : 'text-neutral-300'
              }`}
            />
            <span className="text-[8px] sm:text-[10px] font-black uppercase tracking-wider text-white">
              FILAS
            </span>
            {searchingPlayersCount > 0 && (
              <span className="absolute -top-1 -right-1 px-1 bg-emerald-400 text-black text-[8px] font-black font-mono">
                {searchingPlayersCount}
              </span>
            )}
          </button>

          {inviteToast && (
            <div className="max-w-[145px] px-2 py-1 bg-emerald-950/95 border border-emerald-400 text-[9px] font-bold text-emerald-200 shadow-lg">
              {inviteToast}
            </div>
          )}
        </nav>

        {/* Incoming Party Invites Floating Card */}
        {invites.length > 0 && (
          <div className="pointer-events-auto absolute top-0 left-1/2 -translate-x-1/2 flex flex-col gap-1.5 w-64 sm:w-88 z-40">
            {invites.slice(0, 2).map((inv) => (
              <div
                key={inv.inviteId}
                className="bg-[#111924]/95 border-2 border-emerald-400 px-2.5 py-1.5 shadow-2xl flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-[10px] sm:text-[11px] font-black text-emerald-300 truncate">
                    CONVITE DE {inv.fromNickname}
                  </div>
                  <div className="text-[9px] sm:text-[10px] font-mono text-neutral-300">
                    {inv.gameVariant === 'gladiadores'
                      ? `GLADIADORES · ${(inv.gladiadoresFormat ?? '2v2').toUpperCase()}`
                      : `${inv.isRanked ? 'BR RANQUEADO' : 'CLÁSSICO'} · ${inv.mode.toUpperCase()}`}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onRespondInvite(inv.inviteId, true)}
                    className="px-2 py-1 bg-emerald-500 hover:bg-emerald-400 text-black font-black text-[10px] uppercase cursor-pointer flex items-center gap-0.5"
                  >
                    <Check className="w-3 h-3" /> ACEITAR
                  </button>
                  <button
                    type="button"
                    onClick={() => onRespondInvite(inv.inviteId, false)}
                    className="px-2 py-1 bg-red-900/80 hover:bg-red-800 text-white font-bold text-[10px] uppercase cursor-pointer"
                  >
                    X
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Squad Podium Slots (when Duo / Squad / 2v2) */}
        {showPodiumSlots && (
          <div className="pointer-events-auto absolute bottom-1 left-20 right-[235px] sm:left-24 sm:right-[295px] lg:left-1/2 lg:right-auto lg:-translate-x-1/2 flex flex-col items-center gap-1 z-30 max-w-[420px]">
            <div
              className={`grid gap-1 sm:gap-1.5 w-full ${
                maxTeamSlots === 2 ? 'grid-cols-2 max-w-[290px]' : 'grid-cols-2 sm:grid-cols-4'
              }`}
            >
              {Array.from({ length: maxTeamSlots }).map((_, idx) => {
                const member = effectiveMembers[idx];
                if (member) {
                  const isSelf = account ? member.accountId === account.id : idx === 0;
                  const memberRank = getRankInfo(member.rankPoints);
                  const isAlreadyFriend = friends.some(
                    (f) => f.account.id === member.accountId,
                  );
                  const menuOpen = selectedSlotAccountId === member.accountId && !isSelf;
                  return (
                    <div key={`${member.accountId}-${idx}`} className="relative">
                      {menuOpen && (
                        <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 w-40 bg-[#101620]/98 border-2 border-amber-400 p-1 shadow-2xl space-y-1 z-50">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSlotAccountId(null);
                              if (member.accountId > 0) {
                                onInspectPlayer(member.accountId);
                              }
                            }}
                            className="w-full px-2 py-1 bg-white/5 hover:bg-amber-400 hover:text-black text-left text-[10px] font-black uppercase cursor-pointer"
                          >
                            VER PERFIL
                          </button>

                          {account && member.accountId > 0 && !isAlreadyFriend && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleSendFriendFromSlot(member.publicId, member.nickname)
                              }
                              className="w-full px-2 py-1 bg-emerald-950/80 hover:bg-emerald-400 hover:text-black text-emerald-200 text-left text-[10px] font-black uppercase cursor-pointer"
                            >
                              ADICIONAR AMIGO
                            </button>
                          )}

                          {isPartyLeader && member.accountId > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedSlotAccountId(null);
                                onKickMember(member.accountId);
                              }}
                              className="w-full px-2 py-1 bg-red-950/80 hover:bg-red-500 hover:text-white text-red-200 text-left text-[10px] font-black uppercase cursor-pointer"
                            >
                              EXPULSAR
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setSelectedSlotAccountId(null)}
                            className="w-full px-2 py-1 bg-black/40 hover:bg-white/10 text-neutral-400 text-center text-[9px] font-bold uppercase cursor-pointer"
                          >
                            FECHAR
                          </button>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          soundEngine.playUiClick(650);
                          if (isSelf) {
                            setSelectedSlotAccountId(null);
                            onOpenMyProfile();
                          } else {
                            setSelectedSlotAccountId((cur) =>
                              cur === member.accountId ? null : member.accountId,
                            );
                          }
                        }}
                        className={`w-full bg-[#0e131b]/90 hover:border-amber-300 border-b-2 px-1.5 py-0.5 sm:py-1 flex items-center justify-between gap-1 shadow-xl cursor-pointer transition-colors ${
                          member.isLeader ? 'border-amber-400' : 'border-cyan-400/80'
                        }`}
                      >
                        <div className="flex items-center gap-1 min-w-0">
                          <img
                            src={getPlayerAvatar(
                              member.avatarId ?? member.character?.avatarId,
                              member.character?.modelId,
                            )}
                            alt={member.nickname}
                            className="w-4 h-4 sm:w-5 sm:h-5 object-cover object-top border border-white/30 shrink-0"
                          />
                          {member.isLeader && (
                            <Crown className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-amber-400 shrink-0" />
                          )}
                          <span className="text-[9px] sm:text-[11px] font-black text-white truncate">
                            {member.nickname}
                          </span>
                        </div>
                        {isBrRanked && (
                          <RankEmblemSvg
                            color={memberRank.color}
                            accent={memberRank.accent}
                            iconUrl={memberRank.iconUrl}
                            alt={memberRank.name}
                            className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0"
                          />
                        )}
                      </button>
                    </div>
                  );
                }

                return (
                  <button
                    key={`empty-slot-${idx}`}
                    type="button"
                    onClick={() => {
                      soundEngine.playUiClick();
                      onOpenFriends();
                    }}
                    className="w-full bg-black/55 hover:bg-cyan-950/75 border border-dashed border-white/30 hover:border-cyan-400 px-1.5 py-0.5 sm:py-1 flex items-center justify-between gap-1 text-[9px] sm:text-[10px] text-neutral-200 cursor-pointer transition-colors shadow-lg"
                    title="Convidar amigo para este slot"
                  >
                    <span className="truncate font-bold">
                      {autoFillBots ? 'Bot / +' : '+ Convidar'}
                    </span>
                    <Plus className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-cyan-300 shrink-0" />
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick(520);
                setSelectedSlotAccountId(null);
                if (gameVariant === 'gladiadores') {
                  onChangeGladiadoresFormat('1v1');
                } else if (partyMembers.length > 1) {
                  onLeaveParty();
                } else {
                  onChangeMatchMode('solo');
                }
              }}
              className="px-3 py-0.5 bg-black/75 hover:bg-red-900/90 border border-white/25 text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-neutral-100 flex items-center gap-1 cursor-pointer shadow-lg transition-colors"
            >
              <LogOut className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-amber-300" />
              <span>SAIR</span>
            </button>
          </div>
        )}
      </div>

      {/* BOTTOM BAR: Footer Controls on Left + FORMAR EQUIPE & COMEÇAR on Right */}
      <footer className="flex items-end justify-between gap-2 pt-0.5 shrink-0">
        {/* Bottom-Left Compact Utilities */}
        <div className="pointer-events-auto flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-0.5">
          <button
            type="button"
            onClick={() => {
              soundEngine.unlock();
              onToggleMute();
            }}
            title={muted ? 'Ativar Som' : 'Silenciar Música'}
            className="p-1 sm:p-1.5 bg-black/50 hover:bg-black/75 border border-white/15 text-cyan-300 cursor-pointer transition-colors shrink-0"
          >
            {muted ? (
              <VolumeX className="w-4 h-4 text-red-400" />
            ) : (
              <Volume2 className="w-4 h-4 text-cyan-300" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onOpenAuth();
            }}
            className="px-2 py-1 bg-black/55 hover:bg-black/80 border border-white/15 text-[9px] sm:text-[10px] font-mono text-white/90 hover:text-amber-300 flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0"
            title="Gerenciar Conta / Login Google"
          >
            <KeyRound className="w-3 h-3 shrink-0" />
            <span>{account && !isGuest ? `#${account.publicId}` : 'CONTA'}</span>
          </button>

          <button
            type="button"
            onClick={onBackToMenu}
            className="px-2 py-1 bg-black/55 hover:bg-red-950/85 border border-white/15 text-[9px] sm:text-[10px] font-mono text-white/85 hover:text-white flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0"
            title="Voltar para Tela Inicial"
          >
            <LogOut className="w-3 h-3 shrink-0" />
            <span>MENU</span>
          </button>

          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onOpenCredits();
            }}
            className="hidden sm:flex px-2 py-1 bg-black/55 hover:bg-black/80 border border-white/15 text-[10px] font-mono text-white/85 hover:text-white items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0"
            title="Créditos"
          >
            <Info className="w-3 h-3" />
            <span>CRÉDITOS</span>
          </button>

          {onOpenMapEditor && (
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick(740);
                onOpenMapEditor();
              }}
              className="px-2.5 py-1 bg-cyan-950/90 hover:bg-cyan-900 border border-cyan-400/70 text-[9px] sm:text-[10px] font-black text-cyan-200 hover:text-white flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0 shadow-lg"
              title="Abrir Editor 3D Completo de Bermuda"
            >
              <Hammer className="w-3 h-3 text-cyan-300 shrink-0" />
              <span>EDITOR 3D</span>
            </button>
          )}

          <div className="flex lg:hidden items-center shrink-0">
            <NetworkPingBadge
              pingMs={pingInfo.pingMs}
              disconnected={pingInfo.disconnected}
            />
          </div>
        </div>

        {/* Bottom-Right Primary Actions: FORMAR EQUIPE & COMEÇAR */}
        <div className="pointer-events-auto relative flex items-end gap-1.5 sm:gap-2.5 shrink-0">
          {/* Team / Invite Popover when FORMAR EQUIPE is clicked */}
          {groupMenuOpen && (
            <div className="absolute bottom-full right-0 mb-2 w-[250px] sm:w-[295px] bg-[#0e151e]/96 border border-cyan-400/70 p-2.5 shadow-2xl space-y-2 z-50 max-h-[58vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-white/10 pb-1.5">
                <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-cyan-300">
                  {gameVariant === 'gladiadores' ? 'FORMAR DUPLA (1v1/2v2)' : 'FORMAR EQUIPE'}
                </span>
                <button
                  type="button"
                  onClick={() => setGroupMenuOpen(false)}
                  className="p-0.5 hover:bg-white/10 text-neutral-300 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1">
                {gameVariant === 'gladiadores'
                  ? (['1v1', '2v2'] as GladiadoresFormat[]).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        disabled={!isPartyLeader}
                        onClick={() => {
                          soundEngine.playUiClick(700);
                          onChangeGladiadoresFormat(fmt);
                        }}
                        className={`py-1 text-[10px] sm:text-[11px] font-black uppercase border cursor-pointer disabled:opacity-50 ${
                          gladiadoresFormat === fmt
                            ? 'bg-cyan-500 text-black border-cyan-200'
                            : 'bg-black/50 hover:bg-white/10 text-white border-white/15'
                        }`}
                      >
                        {fmt}
                      </button>
                    ))
                  : (['solo', 'duo', 'squad'] as MatchMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        disabled={!isPartyLeader}
                        onClick={() => {
                          soundEngine.playUiClick(700);
                          onChangeMatchMode(m);
                        }}
                        className={`py-1 text-[10px] sm:text-[11px] font-black uppercase border cursor-pointer disabled:opacity-50 ${
                          matchMode === m
                            ? 'bg-cyan-500 text-black border-cyan-200'
                            : 'bg-black/50 hover:bg-white/10 text-white border-white/15'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
              </div>

              {gameVariant === 'br' && matchMode !== 'solo' && (
                <button
                  type="button"
                  disabled={!isPartyLeader}
                  onClick={() => {
                    soundEngine.playUiClick(640);
                    onChangeAutoFillBots(!autoFillBots);
                  }}
                  className={`w-full py-1 px-2 border text-[9px] font-black uppercase flex items-center justify-between cursor-pointer disabled:opacity-50 ${
                    autoFillBots
                      ? 'bg-emerald-950/85 border-emerald-400/70 text-emerald-200'
                      : 'bg-black/60 border-neutral-600 text-neutral-300'
                  }`}
                >
                  <span>Auto-Formação (Bots)</span>
                  <span>{autoFillBots ? 'ON' : 'OFF'}</span>
                </button>
              )}

              <div className="space-y-1 pt-1 border-t border-white/10">
                <div className="flex items-center justify-between text-[9px] sm:text-[10px] font-bold uppercase text-neutral-300">
                  <span>AMIGOS ({sortedFriends.length})</span>
                  <button
                    type="button"
                    onClick={() => {
                      setGroupMenuOpen(false);
                      onOpenFriends();
                    }}
                    className="text-amber-300 hover:underline cursor-pointer"
                  >
                    ABRIR LISTA
                  </button>
                </div>
                {sortedFriends.length > 0 ? (
                  <div className="max-h-28 overflow-y-auto space-y-1">
                    {sortedFriends.slice(0, 4).map((f) => {
                      const online = f.presence === 'lobby' || f.presence === 'matchmaking';
                      return (
                        <div
                          key={f.friendshipId}
                          className="flex items-center justify-between gap-2 bg-black/45 px-2 py-1 border border-white/10"
                        >
                          <button
                            type="button"
                            onClick={() => onInspectPlayer(f.account.id)}
                            className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                online ? 'bg-emerald-400' : 'bg-neutral-500'
                              }`}
                            />
                            <span className="text-[10px] font-bold truncate">
                              {f.account.nickname}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={!online}
                            onClick={() => void handleQuickInviteFriend(f)}
                            className="px-1.5 py-0.5 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-black text-[9px] font-black uppercase cursor-pointer"
                          >
                            CONVIDAR
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setGroupMenuOpen(false);
                      onOpenFriends();
                    }}
                    className="w-full py-1.5 bg-white/5 hover:bg-white/10 border border-white/15 text-[10px] font-bold text-cyan-200 cursor-pointer"
                  >
                    + ADICIONAR AMIGOS POR ID
                  </button>
                )}
              </div>
            </div>
          )}

          {isSearchingMatch ? (
            <div className="min-w-[220px] sm:min-w-[270px] bg-[#111924]/95 border-2 border-amber-400 px-3 py-1.5 sm:py-2 flex items-center justify-between gap-3 shadow-[0_0_24px_rgba(251,191,36,0.3)]">
              <div className="flex-1 text-center leading-tight">
                <div className="text-sm sm:text-lg font-black font-mono tabular-nums text-amber-300">
                  {Math.floor(searchElapsedSec / 60)}:
                  {String(searchElapsedSec % 60).padStart(2, '0')}
                </div>
                <div className="text-[9px] sm:text-[11px] font-bold tracking-wide text-neutral-200">
                  Buscando partida...
                </div>
              </div>
              {(!account || isPartyLeader) && (
                <button
                  type="button"
                  onClick={onCancelSearch}
                  title="Cancelar busca"
                  className="p-1.5 bg-black/60 hover:bg-red-900/90 border border-white/20 text-neutral-200 hover:text-white cursor-pointer transition-colors shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  soundEngine.playUiClick(650);
                  setGroupMenuOpen((v) => !v);
                }}
                className="px-3 sm:px-4 py-2 sm:py-3 bg-[#173647]/92 hover:bg-[#1e4a62] active:scale-[0.985] border border-cyan-300/45 -skew-x-[12deg] text-white font-black text-[10px] sm:text-xs uppercase tracking-wider shadow-xl cursor-pointer transition-all whitespace-nowrap"
              >
                <span className="skew-x-[12deg] flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-cyan-300 shrink-0" />
                  <span>FORMAR EQUIPE</span>
                </span>
              </button>

              <button
                type="button"
                disabled={Boolean(account && !isPartyLeader)}
                onClick={onStartMatch}
                className="px-6 sm:px-10 py-2.5 sm:py-3.5 bg-gradient-to-b from-[#fbbf24] via-[#f59e0b] to-[#d97706] hover:brightness-110 active:scale-[0.985] disabled:from-neutral-700 disabled:to-neutral-700 disabled:text-neutral-300 border-2 border-amber-200/70 -skew-x-[12deg] text-[#1a0f02] font-black text-sm sm:text-lg uppercase tracking-widest shadow-[0_6px_26px_rgba(245,158,11,0.45)] cursor-pointer disabled:cursor-not-allowed transition-all whitespace-nowrap"
              >
                <span className="skew-x-[12deg] block">
                  {account && !isPartyLeader ? 'AGUARDANDO' : 'COMEÇAR'}
                </span>
              </button>
            </>
          )}
        </div>
      </footer>
    </div>
  );
};
