import React from 'react';
import { Text, View } from 'react-native';
import { useProfile } from './use-profile';
export function ProfileScreen() {
  const p = useProfile();
  return (
    <View>
      <Text>Profile</Text>
      <Text>{p.name}</Text>
    </View>
  );
}
