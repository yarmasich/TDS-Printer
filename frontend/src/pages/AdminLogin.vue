<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import InputText from "primevue/inputtext";
import Button from "primevue/button";
import { useAuth } from "@/stores/auth";
import { ApiError } from "@/api/client";

const auth = useAuth();
const router = useRouter();
const route = useRoute();

const username = ref("");
const password = ref("");
const loading = ref(false);
const error = ref<string | null>(null);

onMounted(async () => {
  auth.load();
  await auth.checkStatus();
  if (auth.isAuthenticated) {
    await router.replace((route.query.redirect as string) || "/admin");
  }
});

async function submit() {
  if (loading.value || auth.configured !== true || !username.value.trim() || !password.value) return;
  error.value = null;
  loading.value = true;
  try {
    const user = username.value.trim();
    const pass =
      typeof password.value === "string"
        ? password.value
        : String(password.value ?? "");
    await auth.login(user, pass);
    await router.replace((route.query.redirect as string) || "/admin");
  } catch (e: unknown) {
    error.value =
      e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e);
  } finally {
    loading.value = false;
  }
}
</script>

<script lang="ts">
// The shared sign-in frame and the kit's load error, for the template. They
// are registered here, in a plain <script>, so the <script setup> above stays
// exactly the text tests/operator-auth-ux.test.mjs runs.
import LoginShell from "@/components/operator/LoginShell.vue";
import LoadError from "@/components/admin/ui/LoadError.vue";

export default { components: { LoginShell, LoadError } };
</script>

<template>
  <LoginShell title="Admin sign-in">
    <template v-if="auth.statusLoading || auth.statusError || auth.configured === false" #notice>
      <p v-if="auth.statusLoading" role="status" class="ls-note">
        <i class="pi pi-spin pi-spinner" aria-hidden="true" />
        <span>Checking sign-in availability…</span>
      </p>
      <LoadError
        v-else-if="auth.statusError"
        :message="`Could not check sign-in availability. ${auth.statusError}`"
        @retry="auth.checkStatus()"
      />
      <p v-else-if="auth.configured === false" class="ls-note ls-note--danger" role="alert">
        <i class="pi pi-exclamation-circle" aria-hidden="true" />
        <span>
          Server admin auth is not configured. Set
          <code>ADMIN_USERNAME</code>, <code>ADMIN_PASSWORD</code>, and
          <code>ADMIN_JWT_SECRET</code> on the API host.
        </span>
      </p>
    </template>

    <form class="al-form" @submit.prevent="submit">
      <label class="ls-field" for="admin-user">
        <span class="ls-label">Username</span>
        <InputText
          id="admin-user"
          v-model="username"
          autocomplete="username"
          class="al-input"
          :disabled="auth.configured !== true || loading"
          autocapitalize="off"
          :spellcheck="false"
        />
      </label>

      <label class="ls-field" for="admin-pass">
        <span class="ls-label">Password</span>
        <InputText
          id="admin-pass"
          v-model="password"
          type="password"
          autocomplete="current-password"
          class="al-input"
          :disabled="auth.configured !== true || loading"
        />
      </label>

      <Button
        type="submit"
        label="Sign in"
        class="ls-submit al-submit"
        :loading="loading"
        :disabled="auth.configured !== true || loading || !username.trim() || !password"
      />

      <p v-if="error" class="ls-error" role="alert">
        <i class="pi pi-exclamation-circle" aria-hidden="true" />
        <span>{{ error }}</span>
      </p>
    </form>

    <template #footer>
      <p class="al-foot">
        Looking for the print page? It needs a station account.
        <RouterLink to="/" class="ls-link">Open Print</RouterLink>
      </p>
    </template>
  </LoginShell>
</template>

<style scoped>
/* Mouse sizes: the admin signs in at a desk (48px fields, 52px button). */
.al-form {
  display: block;
}
.ls-field:first-child {
  margin-top: 0;
}
.al-input {
  display: block;
  width: 100%;
  height: 48px;
  padding-inline: 13px;
}
.al-submit {
  height: 52px;
  margin-top: 22px;
  border-radius: 13px;
  font-size: 1.06em;
}
.al-foot {
  margin: 0;
}
/* A finger-sized target without stretching the line when it wraps. */
.al-foot .ls-link {
  padding: 12px 2px;
}
</style>
