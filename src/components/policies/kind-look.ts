import type { PolicyRef } from '@/model/types';

/**
 * The colour a policy's kind is named in, wherever its name stands beside it (the panel's Selected by, the policy list's
 * Kind column): its line's colour on the map, so a person matches a policy to its lines. Both Cilium kinds draw one line.
 */
export const KIND_TEXT_LOOK: Readonly<Record<PolicyRef['kind'], string>> = {
  NetworkPolicy: 'line-text-networkpolicy',
  AuthorizationPolicy: 'line-text-istio',
  CiliumNetworkPolicy: 'line-text-cilium',
  CiliumClusterwideNetworkPolicy: 'line-text-cilium',
};
