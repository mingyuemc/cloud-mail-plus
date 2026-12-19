<script setup>
import { ref, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { useI18n } from 'vue-i18n';
import { getPushPublicKey, subscribePush, unsubscribePush } from '@/request/push.js';

const { t } = useI18n();

const supported = ref(false);
const subscribed = ref(false);
const permission = ref('default');
const busy = ref(false);
const needsInstall = ref(false);

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from(raw, char => char.charCodeAt(0));
}

async function getRegistration() {
  if (!('serviceWorker' in navigator)) {
    return null;
  }
  const existing = await navigator.serviceWorker.getRegistration();
  if (existing?.active && existing.pushManager) {
    return existing;
  }
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, reject) => setTimeout(() => reject(new Error('service-worker-timeout')), 5000))
  ]).catch(() => null);
}

onMounted(async () => {
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isStandalone = window.navigator.standalone === true
    || window.matchMedia?.('(display-mode: standalone)')?.matches;
  needsInstall.value = isIos && !isStandalone;

  supported.value = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (!supported.value) {
    return;
  }

  permission.value = Notification.permission;
  const registration = await getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  subscribed.value = !!subscription;
});

async function enable() {
  if (busy.value) {
    return;
  }
  busy.value = true;
  try {
    if (!supported.value) {
      ElMessage.error(t('pushUnsupported'));
      return;
    }
    if (needsInstall.value) {
      ElMessage.warning(t('pushIosInstall'));
      return;
    }

    const permissionResult = await Notification.requestPermission();
    permission.value = permissionResult;
    if (permissionResult !== 'granted') {
      ElMessage.error(t('pushDenied'));
      return;
    }

    const config = await getPushPublicKey();
    const publicKey = config?.publicKey || '';
    if (!publicKey || config?.enabled === false) {
      ElMessage.error(t('pushServerNotConfigured'));
      return;
    }

    const registration = await getRegistration();
    if (!registration) {
      ElMessage.error(t('pushServiceWorkerMissing'));
      return;
    }

    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey)
      });
    }

    await subscribePush(subscription.toJSON());
    subscribed.value = true;
    ElMessage.success(t('pushSubscribed'));
  } catch (e) {
    ElMessage.error(t('pushSubscribeFailed') + ' ' + (e?.message || e));
  } finally {
    busy.value = false;
  }
}

async function disable() {
  if (busy.value) {
    return;
  }
  busy.value = true;
  try {
    const registration = await getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    await unsubscribePush(subscription?.endpoint).catch(() => {});
    if (subscription) {
      await subscription.unsubscribe();
    }
    subscribed.value = false;
    ElMessage.success(t('pushUnsubscribed'));
  } catch (e) {
    ElMessage.error(t('pushUnsubscribeFailed') + ' ' + (e?.message || e));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="push-settings">
    <h2>🔔 {{ $t('pushNotifications') }}</h2>
    <p class="hint">{{ $t('pushEnableHelp') }}</p>

    <div class="row">
      <span class="status" :class="{ on: subscribed }">
        {{ subscribed ? $t('pushStatusOn') : $t('pushStatusOff') }}
      </span>
      <el-button
        v-if="!subscribed"
        type="primary"
        :loading="busy"
        :disabled="!supported || needsInstall"
        @click="enable"
      >
        {{ $t('pushEnable') }}
      </el-button>
      <el-button v-else :loading="busy" @click="disable">
        {{ $t('pushDisable') }}
      </el-button>
    </div>

    <el-alert
      v-if="needsInstall"
      :title="$t('pushIosInstall')"
      type="warning"
      :closable="false"
      show-icon
    />
    <el-alert
      v-else-if="!supported"
      :title="$t('pushUnsupported')"
      type="info"
      :closable="false"
      show-icon
    />
    <el-alert
      v-else-if="permission === 'denied'"
      :title="$t('pushDenied')"
      type="error"
      :closable="false"
      show-icon
    />
  </div>
</template>

<style scoped>
.push-settings {
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.hint {
  color: #6b7280;
  font-size: 13px;
}
.row {
  display: flex;
  align-items: center;
  gap: 14px;
}
.status {
  font-size: 13px;
  color: #9ca3af;
}
.status.on {
  color: #16a34a;
}
</style>
