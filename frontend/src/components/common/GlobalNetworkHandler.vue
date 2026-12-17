<template>
    <div style="display: none;">
        <!-- This component is invisible but ensures network event listeners are always active -->
    </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue';
import { logger } from '../../utils/logger';
import { getSupabaseClient } from '../../data/supabaseClient';
import { processSyncQueue } from '../../data/syncQueue';
import { useNotifications } from '../../composables/useNotifications';

/**
 * Global Network Event Handler
 * This component must be mounted in App.vue to ensure network events
 * are always listened to, regardless of route changes or component lifecycle
 */

let isRegistered = false;
const { showWarning } = useNotifications();

const handleOnline = async () => {
    logger.log('🟢 [GlobalNetworkHandler] Network ONLINE event fired!');
    
    // SDD-012 §3.7: No abortar si getSession() es null; processSyncQueue ejecuta Anti-401 (refreshSession + PausadaPorAuth)
    try {
        logger.log('✅ [GlobalNetworkHandler] Calling processSyncQueue()...');
        await processSyncQueue();
    } catch (error) {
        logger.error('❌ [GlobalNetworkHandler] Failed to process sync queue:', error);
        showWarning('No se pudo procesar la cola de sincronización pendiente.');
    }
};

const handleAuthResumed = () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    logger.log('🔓 [GlobalNetworkHandler] Sesión/pase renovado — reanudando syncQueue...');
    processSyncQueue();
};

const handleOffline = () => {
    logger.log('🔴 [GlobalNetworkHandler] Network OFFLINE event fired!');
};

onMounted(() => {
    if (isRegistered) {
        console.warn('[GlobalNetworkHandler] Already registered, skipping...');
        return;
    }
    
    logger.log('🎯 [GlobalNetworkHandler] Mounting global network event listeners');
    logger.log(`📡 [GlobalNetworkHandler] Current navigator.onLine: ${navigator.onLine}`);
    
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('sync:auth_resumed', handleAuthResumed);
    
    isRegistered = true;
    logger.log('✅ [GlobalNetworkHandler] Event listeners registered successfully');
    
    // Process sync queue on mount if already online AND user is authenticated
    // (the 'online' event only fires on network state CHANGES, not on mount)
    if (navigator.onLine) {
        logger.log('🔄 [GlobalNetworkHandler] Already online - checking sync queue on mount...');
        setTimeout(async () => {
            try {
                // Check for active session BEFORE processing queue
                const supabase = getSupabaseClient();
                if (!supabase) {
                    logger.log('ℹ️ [GlobalNetworkHandler] Supabase not configured, skipping sync queue.');
                    return;
                }
                const { data: { session } } = await supabase.auth.getSession();
                if (!session) {
                    logger.log('ℹ️ [GlobalNetworkHandler] No active session, skipping sync queue on mount.');
                    return;
                }

                logger.log('✅ [GlobalNetworkHandler] Calling processSyncQueue() from mount...');
                await processSyncQueue();
            } catch (error) {
                logger.error('❌ [GlobalNetworkHandler] Failed to process sync queue on mount:', error);
                showWarning('No se pudo procesar la cola de sincronización pendiente.');
            }
        }, 1500); // Delay to ensure stores and auth are initialized
    }
});

onUnmounted(() => {
    logger.log('🗑️ [GlobalNetworkHandler] Unmounting (this should NOT happen unless app closes)');
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
    window.removeEventListener('sync:auth_resumed', handleAuthResumed);
    isRegistered = false;
});
</script>
