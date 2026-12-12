// ============================================================
//  CONFIGURATION — à remplir avant le déploiement (voir GUIDE)
//  Ces valeurs sont PUBLIQUES par conception : la sécurité est assurée
//  par les règles RLS de la base, pas par le secret de cette clé.
//  ⚠️ N'écrivez JAMAIS ici la clé "service_role".
// ============================================================
export const CONFIG = {
  // Supabase > Project Settings > API > Project URL
  SUPABASE_URL: 'https://aqphjbueisfmjbfpfkwr.supabase.co',
  // Supabase > Project Settings > API > anon / public key
  SUPABASE_ANON_KEY: 'sb_publishable_Pa40Qdec42_ChOlkK7yYCQ_H1EhK1FR',
  // Clé PUBLIQUE VAPID pour les notifications push (voir GUIDE, étape 5)
  VAPID_PUBLIC_KEY: 'BOF9p84l3ggSU2d0nSmSSPG1Ae7tqX77D4dA3CQVy2cEYot__EzjeKbaTZSQDLrTyPGkGUkTwJuCasbGjQteT9I',
  APP_NAME: 'Culture Team',
};
