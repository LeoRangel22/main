/* Dedicated password reset: never persist a recovery session in the events app. */
(() => {
  "use strict";
  const allowed = new Set(["eventos@embaixadacarioca.com.br", "financeiro@embaixadacarioca.com.br", "leorangel@gmail.com"]);
  const canonical = "https://leorangel22.github.io/main/recuperar-senha.html";
  const $ = id => document.getElementById(id);
  const requestForm = $("requestForm");
  const passwordForm = $("passwordForm");
  const requestButton = $("requestButton");
  const saveButton = $("saveButton");
  const message = $("message");
  const normalize = email => String(email || "").trim().toLowerCase();
  const fragment = new URLSearchParams(location.hash.slice(1));
  const isCallback = location.hash.length > 1 || location.search.includes("error=");
  const callbackError = fragment.has("error") || new URLSearchParams(location.search).has("error");
  // Remove credentials from the address bar immediately, before any auth request.
  if (isCallback) history.replaceState(null, "", location.pathname);
  let client, recoveryUser = null, busy = false;
  function notice(text, kind = "info") {
    message.textContent = text;
    message.dataset.kind = kind;
  }
  function setBusy(value) {
    busy = value;
    requestButton.disabled = value;
    saveButton.disabled = value;
  }
  function showRequest(text, kind = "error") {
    recoveryUser = null;
    passwordForm.hidden = true;
    requestForm.hidden = false;
    $("heading").textContent = "Recuperar senha";
    notice(text, kind);
  }
  function requestError(error) {
    const status = Number(error?.status);
    if (status === 429 || error?.code === "over_email_send_rate_limit") {
      return "Aguarde alguns minutos antes de solicitar outro link.";
    }
    if (status >= 500 || /smtp|sending recovery email/i.test(String(error?.message || ""))) {
      return "O serviço de e-mail não conseguiu enviar o link. Avise o administrador e tente novamente após a correção.";
    }
    return "Não foi possível solicitar a recuperação agora. Confira o e-mail e tente novamente.";
  }
  async function clearRecovery() {
    if (!client) return;
    try { await client.auth.signOut({scope: "local"}); } catch { /* ephemeral session only */ }
  }
  requestForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy || !client) return;
    const email = normalize($("email").value);
    if (!allowed.has(email)) {
      notice("Use o e-mail autorizado da equipe.", "error");
      return;
    }
    setBusy(true);
    try {
      const {error} = await client.auth.resetPasswordForEmail(email, {redirectTo: canonical});
      if (error) throw error;
      notice("Solicitação aceita. Confira sua caixa de entrada e o spam. Abra o link mais recente para definir uma nova senha.", "success");
    } catch (error) {
      notice(requestError(error), "error");
    } finally { setBusy(false); }
  });
  passwordForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy || !client || !recoveryUser) return;
    const password = $("password").value;
    if (password.length < 12 || password !== $("confirmPassword").value) {
      notice("Use pelo menos 12 caracteres e confirme a mesma senha.", "error");
      return;
    }
    setBusy(true);
    try {
      const verified = await client.auth.getUser();
      if (verified.error || verified.data?.user?.id !== recoveryUser.id || !allowed.has(normalize(verified.data.user.email))) {
        await clearRecovery();
        showRequest("O link não é mais válido. Solicite outro link.");
        return;
      }
      const {error} = await client.auth.updateUser({password});
      if (error) throw error;
      recoveryUser = null;
      await clearRecovery();
      requestForm.hidden = true;
      passwordForm.hidden = true;
      $("heading").textContent = "Senha atualizada";
      notice("Senha alterada com sucesso. Volte para entrar com sua nova senha.", "success");
      $("backLink").focus();
    } catch (error) {
      if (Number(error?.status) === 401 || error?.code === "session_not_found") {
        await clearRecovery();
        showRequest("Sua sessão de recuperação expirou. Solicite outro link.");
      } else {
        notice("Não foi possível alterar a senha. Escolha uma senha diferente, confira os requisitos e tente novamente.", "error");
      }
    } finally {
      $("password").value = "";
      $("confirmPassword").value = "";
      setBusy(false);
    }
  });
  async function start() {
    const config = window.APPROVAL_CONFIG;
    if (!window.supabase?.createClient || !config?.url || !config?.key) {
      notice("Não foi possível conectar ao serviço de acesso. Recarregue a página e tente novamente.", "error");
      requestButton.disabled = true;
      return;
    }
    client = window.supabase.createClient(config.url, config.key, {
      auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, flowType: "implicit", storageKey: "events-recovery-only-v1"}
    });
    if (!isCallback) return;
    requestForm.hidden = true;
    setBusy(true);
    notice("Verificando o link de recuperação…");
    try {
      const access_token = fragment.get("access_token");
      const refresh_token = fragment.get("refresh_token");
      if (callbackError || fragment.get("type") !== "recovery" || !access_token || !refresh_token) {
        throw Error("invalid_recovery_link");
      }
      const result = await client.auth.setSession({access_token, refresh_token});
      if (result.error || !result.data?.session) throw Error("invalid_recovery_session");
      const {data, error} = await client.auth.getUser();
      if (error || !data?.user?.id || !allowed.has(normalize(data.user.email)) || result.data.session.user?.id !== data.user.id) {
        throw Error("invalid_recovery_user");
      }
      recoveryUser = {id: data.user.id};
      $("heading").textContent = "Definir nova senha";
      $("account").textContent = "Conta: " + normalize(data.user.email);
      passwordForm.hidden = false;
      notice("Escolha uma nova senha para sua conta da equipe.");
      $("password").focus();
    } catch {
      await clearRecovery();
      showRequest("Link inválido ou expirado. Solicite um novo link de recuperação.");
    } finally { setBusy(false); }
  }
  start().catch(() => {
    showRequest("Não foi possível conectar ao serviço de acesso. Recarregue a página.", "error");
    setBusy(false);
    requestButton.disabled = true;
  });
})();
