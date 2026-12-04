import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { createAuthClient } from "better-auth/react";
import { Eye, EyeOff, Leaf, LockKeyhole, Mail, UserRound } from "lucide-react";
import type { AuthUser } from "../shared/types";

const authClient = createAuthClient();
const AuthContext = createContext<{
  user: AuthUser;
  signOut: () => Promise<boolean>;
} | null>(null);
export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("Authenticated app requires AuthBoundary");
  return value;
}
function errorText(code?: string) {
  if (
    [
      "INVALID_EMAIL_OR_PASSWORD",
      "INVALID_PASSWORD",
      "USER_NOT_FOUND",
    ].includes(code ?? "")
  )
    return "Неверный email или пароль. Проверьте данные и попробуйте ещё раз.";
  if (code?.includes("USER_ALREADY_EXISTS"))
    return "Этот email уже используется. Попробуйте войти в аккаунт.";
  if (code === "PASSWORD_TOO_SHORT")
    return "Пароль должен содержать не меньше 12 символов.";
  if (code === "TOO_MANY_REQUESTS")
    return "Слишком много попыток. Попробуйте немного позже.";
  return "Не удалось выполнить запрос. Попробуйте ещё раз.";
}
export function AuthBoundary({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const restore = useCallback(async () => {
    setPending(true);
    setError("");
    try {
      const result = await authClient.getSession({
        query: { disableCookieCache: true },
      });
      if (result.error) {
        setError("Не удалось проверить вход. Попробуйте обновить соединение.");
        return;
      }
      setUser(result.data?.user ?? null);
    } catch {
      setError("Сервер пока недоступен. Попробуйте ещё раз через минуту.");
    } finally {
      setPending(false);
    }
  }, []);
  useEffect(() => {
    void restore();
    const expired = () => {
      setUser(null);
      setError("Сессия завершилась. Войдите снова.");
    };
    window.addEventListener("session-expired", expired);
    return () => window.removeEventListener("session-expired", expired);
  }, [restore]);
  async function signOut() {
    try {
      const result = await authClient.signOut();
      if (result.error) return false;
      setUser(null);
      return true;
    } catch {
      return false;
    }
  }
  if (pending)
    return (
      <div className="loading-screen">
        <img src="/favicon.svg" alt="" />
        <h1>Mental</h1>
        <p>Открываем ваше пространство…</p>
      </div>
    );
  if (user)
    return (
      <AuthContext.Provider value={{ user, signOut }}>
        {children}
      </AuthContext.Provider>
    );
  return <AuthScreen error={error} setError={setError} onSuccess={restore} />;
}
function AuthScreen({
  error,
  setError,
  onSuccess,
}: {
  error: string;
  setError: (message: string) => void;
  onSuccess: () => Promise<void>;
}) {
  const [mode, setMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (mode === "sign-up" && password !== confirmation) {
      setError("Пароли не совпадают.");
      return;
    }
    setBusy(true);
    try {
      const result =
        mode === "sign-up"
          ? await authClient.signUp.email({
              name: name.trim(),
              email: email.trim(),
              password,
            })
          : await authClient.signIn.email({ email: email.trim(), password });
      if (result.error) {
        setError(errorText(result.error.code));
        return;
      }
      setPassword("");
      setConfirmation("");
      await onSuccess();
    } catch {
      setError("Сервер пока недоступен. Попробуйте ещё раз через минуту.");
    } finally {
      setBusy(false);
    }
  }
  function chooseMode(next: typeof mode) {
    setMode(next);
    setError("");
    setPassword("");
    setConfirmation("");
  }
  return (
    <main className="auth-page">
      <section className="auth-story">
        <a href="/" className="brand">
          <img src="/favicon.svg" alt="" />
          <span>
            mental<span className="brand-dot">.</span>
          </span>
        </a>
        <div className="auth-story-content">
          <div className="auth-art" aria-hidden="true">
            <div />
            <div />
            <Leaf size={75} strokeWidth={1} />
          </div>
          <span className="eyebrow">В СВОЁМ РИТМЕ</span>
          <h1>
            Хорошие перемены <br />
            начинаются с малого.
          </h1>
          <p>
            Ваши привычки, планы и небольшие победы.
            <br />
            Одно спокойное место для всего, что важно.
          </p>
        </div>
        <p className="auth-story-footer">
          Регулярность важнее идеального результата.
        </p>
      </section>
      <section className="auth-form-section">
        <div className="auth-form-card">
          <nav className="auth-tabs" aria-label="Вход и регистрация">
            <button
              className={mode === "sign-in" ? "active" : ""}
              onClick={() => chooseMode("sign-in")}
            >
              Вход
            </button>
            <button
              className={mode === "sign-up" ? "active" : ""}
              onClick={() => chooseMode("sign-up")}
            >
              Регистрация
            </button>
          </nav>
          <h2>
            {mode === "sign-in" ? "Рады вас видеть" : "Ваше пространство ждёт"}
          </h2>
          <p>
            {mode === "sign-in"
              ? "Войдите, чтобы продолжить с того места, где остановились."
              : "Создайте аккаунт и сделайте свой первый небольшой шаг."}
          </p>
          <form onSubmit={submit} className="auth-form">
            {error && (
              <div role="alert" className="auth-error">
                {error}
              </div>
            )}
            {mode === "sign-up" && (
              <label>
                Как вас зовут
                <div className="auth-input">
                  <UserRound size={18} />
                  <input
                    required
                    autoComplete="name"
                    maxLength={80}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ваше имя"
                  />
                </div>
              </label>
            )}
            <label>
              Email
              <div className="auth-input">
                <Mail size={18} />
                <input
                  required
                  type="email"
                  autoComplete="email"
                  maxLength={254}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                />
              </div>
            </label>
            <label>
              Пароль
              <div className="auth-input">
                <LockKeyhole size={18} />
                <input
                  required
                  type={visible ? "text" : "password"}
                  aria-label="Пароль"
                  minLength={mode === "sign-up" ? 12 : undefined}
                  maxLength={128}
                  autoComplete={
                    mode === "sign-up" ? "new-password" : "current-password"
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    mode === "sign-up" ? "Не меньше 12 символов" : "Ваш пароль"
                  }
                />
                <button
                  className="icon-button"
                  type="button"
                  aria-label={visible ? "Скрыть пароль" : "Показать пароль"}
                  onClick={() => setVisible(!visible)}
                >
                  {visible ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </label>
            {mode === "sign-up" && (
              <label>
                Повторите пароль
                <div className="auth-input">
                  <LockKeyhole size={18} />
                  <input
                    required
                    type={visible ? "text" : "password"}
                    minLength={12}
                    maxLength={128}
                    autoComplete="new-password"
                    value={confirmation}
                    onChange={(e) => setConfirmation(e.target.value)}
                    placeholder="Ещё раз тот же пароль"
                  />
                </div>
              </label>
            )}
            <button disabled={busy} className="button primary auth-submit">
              {busy
                ? "Подождите…"
                : mode === "sign-in"
                  ? "Войти в пространство"
                  : "Создать аккаунт"}
            </button>
          </form>
          <p className="auth-switch">
            {mode === "sign-in" ? "Пока нет аккаунта?" : "Уже есть аккаунт?"}{" "}
            <button
              className="text-button"
              onClick={() =>
                chooseMode(mode === "sign-in" ? "sign-up" : "sign-in")
              }
            >
              {mode === "sign-in" ? "Зарегистрироваться" : "Войти"}
            </button>
          </p>
          <span className="auth-privacy">
            <LockKeyhole size={14} />
            Ваши доски видны только вам.
          </span>
        </div>
      </section>
    </main>
  );
}
