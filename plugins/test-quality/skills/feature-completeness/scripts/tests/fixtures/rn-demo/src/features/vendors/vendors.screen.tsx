import React from 'react';
import { FlatList, Text, TextInput } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { z } from 'zod';
import { useVendors } from './use-vendors';
import { api } from '../../core/api';

const noteSchema = z.object({ note: z.string().max(200) });

export function VendorsScreen() {
  const { orgId } = useLocalSearchParams<{ orgId: string }>();
  const router = useRouter();
  const { state, retry, canInvite } = useVendors(orgId);
  if (state.status === 'loading') return <Text>Loading…</Text>;
  if (state.status === 'error') return <Text onPress={retry}>Could not load vendors</Text>;
  const invite = async () => {
    await api.post(`/orgs/${orgId}/vendors/invite`, { note: noteSchema.parse({ note: '' }).note });
  };
  return (
    <>
      {canInvite && <Text onPress={invite}>Invite</Text>}
      <TextInput maxLength={200} />
      <FlatList
        data={state.vendors}
        ListEmptyComponent={<Text>No vendors found.</Text>}
        renderItem={({ item }) => <Text onPress={() => router.push({ pathname: '/vendors/[id]', params: { id: item.id } })}>{item.name}</Text>}
      />
    </>
  );
}
