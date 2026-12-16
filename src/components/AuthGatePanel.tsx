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

const REMEMBERED_LOGIN_STORAGE_KEY = 'playon_remembered_login_v1';

interface RememberedLoginPayload {
  name: string;
  password: string;
}

function loadRememberedLogin(): RememberedLoginPayload | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(REMEMBERED_LOGIN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RememberedLoginPayload>;
    if (typeof parsed.name === 'string' && typeof parsed.password === 'string') {
      return { name: parsed.name, password: parsed.password };
    }
    return null;
  } catch {
    return null;
  }
}

function saveRememberedLogin(name: string, password: string): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(
      REMEMBERED_LOGIN_STORAGE_KEY,
      JSON.stringify({ name, password })
    );
  } catch {
    // Ignore storage error
  }
}

function clearRememberedLogin(): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(REMEMBERED_LOGIN_STORAGE_KEY);
  } catch {
    // Ignore storage error
  }
}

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

  const [initialRemembered] = useState<RememberedLoginPayload | null>(() => loadRememberedLogin());
  const [loginName, setLoginName] = useState(() => initialRemembered?.name || '');
  const [loginPassword, setLoginPassword] = useState(() => initialRemembered?.password || '');
  const [rememberCredentials, setRememberCredentials] = useState(() => Boolean(initialRemembered));

  const [displayName, setDisplayName] = useState('');
  const [registerPassword, setRegisterPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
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
      const activeName = (mode === 'login' ? loginName : displayName).trim();
      const activePassword = mode === 'login' ? loginPassword : registerPassword;

      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          mode === 'login'
            ? {
                identifier: activeName,
                username: activeName,
                password: activePassword,
                deviceId: device.deviceId,
                deviceName: device.deviceName,
                deviceType: device.deviceType,
              }
            : {
                displayName: activeName,
                password: activePassword,
                deviceId: device.deviceId,
                deviceName: device.deviceName,
                deviceType: device.deviceType,
                ...(mode === 'register' && cleanedCode ? { inviteCode: cleanedCode } : {}),
              }
        ),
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

      if (mode === 'login') {
        if (rememberCredentials) {
          saveRememberedLogin(activeName, activePassword);
        } else {
          clearRememberedLogin();
        }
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
                  ? 'Créer un compte'
                  : `Connexion · ${(serverName || 'PlayOn').replace(/\s*Windows\s*Host\b/gi, '').trim() || 'PlayOn'}`}
            </h1>
            <p className="text-xs text-[#9AA3B2] leading-relaxed">
              {mode === 'claim'
                ? 'Créez le compte principal du foyer (Hôte Admin) pour activer votre serveur et accéder au streaming.'
                : mode === 'register'
                  ? 'Entrez votre nom affiché, votre mot de passe et le code unique pour accéder au serveur.'
                  : 'Connectez-vous avec votre nom et votre mot de passe pour accéder au streaming.'}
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
        {mode === 'login' ? (
          <div className="space-y-1.5">
            <label htmlFor="auth-login-name" className="block text-xs font-medium text-[#9AA3B2]">
              Nom
            </label>
            <input
              id="auth-login-name"
              type="text"
              required
              minLength={2}
              maxLength={48}
              autoComplete="username"
              value={loginName}
              onChange={(e) => setLoginName(e.target.value)}
              placeholder="ex. Julien"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
            />
          </div>
        ) : (
          <div className="space-y-1.5">
            <label htmlFor="auth-display" className="block text-xs font-medium text-[#9AA3B2]">
              Nom affiché
            </label>
            <input
              id="auth-display"
              type="text"
              required
              minLength={2}
              maxLength={48}
              autoComplete="username"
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
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={mode === 'login' ? loginPassword : registerPassword}
              onChange={(e) =>
                mode === 'login'
                  ? setLoginPassword(e.target.value)
                  : setRegisterPassword(e.target.value)
              }
              placeholder="••••••••"
              className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
              title={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
              className={`absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg cursor-pointer transition-colors ${
                showPassword ? 'text-[#FB923C]' : 'text-[#9AA3B2] hover:text-[#FDBA74]'
              }`}
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <label className="flex items-center gap-2 text-xs text-[#9AA3B2] hover:text-[#D1D5DB] cursor-pointer select-none pt-0.5">
            <input
              name="auth-show-password"
              type="checkbox"
              checked={showPassword}
              onChange={(e) => setShowPassword(e.target.checked)}
              className="accent-[#FB923C] w-3.5 h-3.5 rounded shrink-0"
            />
            <span>Afficher le mot de passe en écrivant</span>
          </label>
        </div>

        {mode === 'register' && (
          <div className="space-y-1.5">
            <label htmlFor="auth-invite-code" className="block text-xs font-medium text-[#9AA3B2]">
              Code unique pour avoir accès au serveur{' '}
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

        {mode === 'login' && (
          <label className="flex items-center gap-2.5 text-xs text-[#D1D5DB] cursor-pointer select-none">
            <input
              name="auth-remember-credentials"
              type="checkbox"
              checked={rememberCredentials}
              onChange={(e) => {
                const checked = e.target.checked;
                setRememberCredentials(checked);
                if (!checked) {
                  clearRememberedLogin();
                }
              }}
              className="accent-[#FB923C] w-4 h-4 rounded shrink-0"
            />
            <span>Mémoriser le nom et le mot de passe</span>
          </label>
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
                : 'Se connecter'}
        </button>
      </form>

      <p className="text-xs text-[#9AA3B2] flex items-center justify-center gap-1.5 pt-1">
        <ShieldCheck className="w-3.5 h-3.5 text-[#22C55E]" />
        <span>Mots de passe hachés localement (scrypt) · Aucune donnée envoyée vers le cloud</span>
      </p>
    </div>
  );
}
