import http from '@/axios/index.js';

export function getPushPublicKey() {
    return http.get('/push/publicKey')
}

export function subscribePush(subscription) {
    return http.post('/push/subscribe', subscription)
}

export function unsubscribePush(endpoint) {
    return http.delete('/push/subscribe', { params: { endpoint } })
}
