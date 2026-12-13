import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import type { NetworkStatus, PublicUser } from '../types/media';
import { getClientDeviceMeta } from '../utils/format';
import { getPlayOnServerOrigin } from '../utils/clientVersion';
import {
  ServerConnectionQrPanel,
  type ParsedPlayOnQr,
} from './QrCodeTools';
import { PlayOnWordmark } from './PlayOnBrand';

interface AuthGatePanelProps {
  hasAdmin: boolean;
  canClaimOwnerAdmin?: boolean;
  allowSelfRegistration: boolean;
  requireInviteCode?: boolean;
  initialInviteCode?: string;
  serverName: string;
  network?: NetworkStatus | null;
  forceClaimOnly?: boolean;
  compactFormOnly?: boolean;
  onAuthenticated: (user: PublicUser, token: string) => void;
}

export function AuthGatePanel({
  hasAdmin,
  canClaimOwnerAdmin = false,
  allowSelfRegistration,
  requireInviteCode = false,
  initialInviteCode = '',
  serverName,
  network = null,
  forceClaimOnly = false,
  compactFormOnly = false,
  onAuthenticated,
}: AuthGatePanelProps) {
  const allowClaimMode = !hasAdmin && (canClaimOwnerAdmin || forceClaimOnly);
  const [mode, setMode] = useState<'login' | 'register' | 'claim'>(
    allowClaimMode
      ? 'claim'
      : initialInviteCode || requireInviteCode
        ? 'register'
        : 'login'
  );
  const [inviteCode, setInviteCode] = useState(initialInviteCode.toUpperCase());
  const [inviteInfo, setInviteInfo] = useState<{
    checkedCode: string;
    valid: boolean;
    label?: string;
    serverName?: string;
  } | null>(null);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [profilePin, setProfilePin] = useState('');
  const [showProfilePin, setShowProfilePin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [qrConnectStatus, setQrConnectStatus] = useState('');

  useEffect(() => {
    if (!allowClaimMode && mode === 'claim') {
      setMode(initialInviteCode || requireInviteCode ? 'register' : 'login');
    } else if (forceClaimOnly && !hasAdmin) {
      setMode('claim');
    }
  }, [allowClaimMode, forceClaimOnly, hasAdmin, initialInviteCode, mode, requireInviteCode]);

  useEffect(() => {
    if (initialInviteCode) {
      setInviteCode(initialInviteCode.toUpperCase());
      if (hasAdmin) setMode('register');
    }
  }, [initialInviteCode, hasAdmin]);

  useEffect(() => {
    const cleaned = inviteCode.trim().toUpperCase();
    if (!/^LS-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(cleaned)) {
      setInviteInfo(null);
      return;
    }
    let active = true;
    fetch(`/api/invites/validate/${encodeURIComponent(cleaned)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: { valid: boolean; serverName?: string; label?: string } | null
        ) => {
          if (!active || !data) return;
          setInviteInfo({
            checkedCode: cleaned,
            valid: Boolean(data.valid),
            label: data.label,
            serverName: data.serverName,
          });
        }
      )
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [inviteCode]);

  const applyHttpServerConnection = (parsed: ParsedPlayOnQr) => {
    if (parsed.inviteCode) {
      setInviteCode(parsed.inviteCode);
      if (hasAdmin) setMode('register');
    }
    const currentOrigin =
      typeof window !== 'undefined' ? getPlayOnServerOrigin().replace(/\/$/, '') : '';
    const targetOrigin = parsed.serverUrl.replace(/\/$/, '');

    if (currentOrigin && targetOrigin.toLowerCase() === currentOrigin.toLowerCase()) {
      setQrConnectStatus(
        'Connexion établie avec ce serveur. Connectez-vous maintenant au compte principal du foyer.'
      );
      return;
    }

    const inviteSuffix = parsed.inviteCode
      ? `&invite=${encodeURIComponent(parsed.inviteCode)}`
      : '';
    window.location.href = `${targetOrigin}/?mode=client&server=${encodeURIComponent(targetOrigin)}${inviteSuffix}`;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const endpoint =
        mode === 'claim'
          ? '/api/auth/claim-admin'
          : mode === 'register'
            ? '/api/users/register'
            : '/api/auth/login';

      const device = getClientDeviceMeta();
      const cleanedCode = inviteCode.trim().toUpperCase();

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          displayName: displayName || username,
          password,
          deviceId: device.deviceId,
          deviceName: device.deviceName,
          deviceType: device.deviceType,
          ...(mode === 'register' && profilePin.trim() ? { pin: profilePin.trim() } : {}),
          ...(mode === 'register' && cleanedCode ? { inviteCode: cleanedCode } : {}),
        }),
      });
      const data = (await res.json()) as {
        user?: PublicUser;
        token?: string;
        error?: string;
      };

      if (!res.ok || !data.user || !data.token) {
        setError(data.error || 'Authentification refusée.');
        return;
      }
      onAuthenticated(data.user, data.token);
    } catch {
      setError('Impossible de joindre le serveur.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={
        compactFormOnly
          ? 'space-y-4'
          : 'relative max-w-md mx-auto my-6 bg-[#11151E] border border-white/10 rounded-2xl p-6 md:p-8 space-y-5 overflow-hidden shadow-2xl'
      }
    >
      {!compactFormOnly && (
        <>
          <div
            aria-hidden="true"
            className="absolute -top-20 left-1/2 -translate-x-1/2 w-64 h-40 rounded-full bg-[radial-gradient(circle,rgba(251,146,60,0.18)_0%,rgba(251,113,133,0.08)_50%,transparent_75%)] blur-2xl pointer-events-none"
          />
          <div className="relative space-y-3 text-center">
            <div className="flex justify-center py-1">
              <PlayOnWordmark size="lg" />
            </div>
            <div className="w-10 h-10 rounded-xl bg-[#171C28] border border-white/10 flex items-center justify-center mx-auto text-[#FB923C]">
              {mode === 'register' ? <UserPlus className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-[#F4F5F7]">
              {mode === 'claim'
                ? 'Compte principal du foyer'
                : mode === 'register'
                  ? 'Créer ou rejoindre le foyer'
                  : `Connexion · ${(serverName || 'PlayOn').replace(/\s*Windows\s*Host\b/gi, '').trim() || 'PlayOn'}`}
            </h1>
            <p className="text-xs text-[#9AA3B2] leading-relaxed">
              {mode === 'claim'
                ? 'Créez le compte principal du foyer (Hôte Admin) pour activer votre serveur et accéder obligatoirement au streaming.'
                : mode === 'register'
                  ? 'Connectez-vous avec votre code unique et compte foyer.'
                  : 'Connexion obligatoire au compte principal du foyer avant d’accéder au service de streaming.'}
            </p>
          </div>

          <ServerConnectionQrPanel
            network={network}
            compact={true}
            onConnectUrl={applyHttpServerConnection}
          />

          {qrConnectStatus && (
            <p className="text-xs text-[#22C55E] flex items-center gap-1.5 bg-[#22C55E]/10 border border-[#22C55E]/25 rounded-xl px-3 py-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>{qrConnectStatus}</span>
            </p>
          )}
        </>
      )}

      {!hasAdmin && !canClaimOwnerAdmin && !forceClaimOnly && (
        <div className="rounded-xl bg-[#171C28] border border-[#FB923C]/30 px-3.5 py-2.5 text-xs text-[#D1D5DB] leading-relaxed">
          <strong className="text-[#FDBA74]">Compte Admin réservé au propriétaire du serveur.</strong>{' '}
          Seul le propriétaire peut valider ou ajouter un administrateur. Connectez-vous avec votre compte utilisateur pour accéder au foyer.
        </div>
      )}

      {/* Mode Switcher */}
      {!forceClaimOnly && !allowClaimMode && (
        <div className="relative flex items-center gap-1 p-1 rounded-xl bg-[#090B10] border border-white/[0.06]">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError('');
            }}
            className={`flex-1 py-2 rounded-lg text-xs font-medium cursor-pointer transition-all ${
              mode === 'login'
                ? 'playon-btn-primary'
                : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
            }`}
          >
            Se connecter
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError('');
            }}
            className={`flex-1 py-2 rounded-lg text-xs font-medium cursor-pointer transition-all ${
              mode === 'register'
                ? 'playon-btn-primary'
                : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
            }`}
          >
            {allowSelfRegistration && !requireInviteCode ? 'Créer un compte' : 'Code unique'}
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        {mode === 'register' && (
          <div className="space-y-1.5">
            <label htmlFor="auth-invite-code" className="block text-xs font-medium text-[#9AA3B2]">
              Code unique relié au serveur{' '}
              {requireInviteCode || !allowSelfRegistration ? '(requis)' : '(recommandé)'}
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-[#FB923C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="auth-invite-code"
                type="text"
                required={requireInviteCode || !allowSelfRegistration}
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                placeholder="ex. LS-8F3K-92M4"
                className="w-full pl-9 pr-3.5 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-sm font-mono uppercase tracking-wider text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
            </div>
            {inviteInfo && (
              <p
                className={`text-[11px] flex items-center gap-1.5 ${
                  inviteInfo.valid ? 'text-[#22C55E]' : 'text-[#EF4444]'
                }`}
              >
                {inviteInfo.valid ? (
                  <>
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Code validé pour {(inviteInfo.serverName || serverName).replace(/\s*Windows\s*Host\b/gi, '').trim() || 'PlayOn'}
                      {inviteInfo.label ? ` · ${inviteInfo.label}` : ''}
                    </span>
                  </>
                ) : (
                  <span>Code unique invalide, expiré ou déjà utilisé sur ce serveur.</span>
                )}
              </p>
            )}
          </div>
        )}

        <div className="space-y-1.5">
          <label htmlFor="auth-username" className="block text-xs font-medium text-[#9AA3B2]">
            Identifiant du compte foyer
          </label>
          <input
            id="auth-username"
            type="text"
            required
            minLength={3}
            maxLength={32}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="ex. julien.martin"
            className="w-full px-3.5 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
          />
        </div>

        {(mode === 'register' || mode === 'claim') && (
          <div className="space-y-1.5">
            <label htmlFor="auth-display" className="block text-xs font-medium text-[#9AA3B2]">
              Prénom / Nom affiché
            </label>
            <input
              id="auth-display"
              type="text"
              maxLength={48}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="ex. Julien"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
            />
          </div>
        )}

        <div className="space-y-1.5">
          <label htmlFor="auth-password" className="block text-xs font-medium text-[#9AA3B2]">
            Mot de passe (minimum 6 caractères)
          </label>
          <div className="relative">
            <input
              id="auth-password"
              type={showPassword ? 'text' : 'password'}
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
              title={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#FDBA74] cursor-pointer"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {mode === 'register' && (
          <div className="space-y-1.5">
            <label htmlFor="auth-pin" className="block text-xs font-medium text-[#9AA3B2]">
              Code NIP du profil (optionnel · 4 à 12 caractères)
            </label>
            <div className="relative">
              <input
                id="auth-pin"
                type={showProfilePin ? 'text' : 'password'}
                inputMode="numeric"
                maxLength={12}
                value={profilePin}
                onChange={(e) => setProfilePin(e.target.value)}
                placeholder="Laissez vide si aucun NIP désiré"
                className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
              <button
                type="button"
                onClick={() => setShowProfilePin((prev) => !prev)}
                aria-label={showProfilePin ? 'Masquer le code NIP' : 'Afficher le code NIP'}
                title={showProfilePin ? 'Masquer le code NIP' : 'Afficher le code NIP'}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#FDBA74] cursor-pointer"
              >
                {showProfilePin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
        )}

        {error && <p className="text-xs text-[#EF4444]">{error}</p>}

        <button
          type="submit"
          disabled={busy}
          className="w-full py-2.5 rounded-xl playon-btn-primary text-sm cursor-pointer disabled:opacity-50"
        >
          {busy
            ? 'Validation...'
            : mode === 'claim'
              ? 'Activer le compte principal du foyer'
              : mode === 'register'
                ? 'Créer et accéder au streaming'
                : 'Se connecter au foyer'}
        </button>
      </form>

      <p className="text-xs text-[#9AA3B2] flex items-center justify-center gap-1.5 pt-1">
        <ShieldCheck className="w-3.5 h-3.5 text-[#22C55E]" />
        <span>Mots de passe hachés localement (scrypt) · Aucune donnée envoyée vers le cloud</span>
      </p>
    </div>
  );
}
