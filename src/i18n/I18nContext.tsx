import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

export type AppLanguage = 'pt-BR' | 'en' | 'es' | 'zh-CN';

const UI_LANG_STORAGE_KEY = 'dora_social_ui_lang_v1';

export const APP_LANGUAGES: Array<{
  id: AppLanguage;
  label: string;
  shortLabel: string;
  compactLabel: string;
}> = [
  { id: 'pt-BR', label: 'Português (PT-BR)', shortLabel: 'PT-BR', compactLabel: 'Português' },
  { id: 'en', label: 'English (EN)', shortLabel: 'EN', compactLabel: 'English' },
  { id: 'es', label: 'Español (ES)', shortLabel: 'ES', compactLabel: 'Español' },
  { id: 'zh-CN', label: '简体中文', shortLabel: '中文', compactLabel: '简体中文' },
];

export const CONTENT_LANGUAGE_OPTIONS: Array<{ code: string; nativeLabel: string }> = [
  { code: 'all', nativeLabel: 'all' },
  { code: 'pt', nativeLabel: 'Português' },
  { code: 'en', nativeLabel: 'English' },
  { code: 'es', nativeLabel: 'Español' },
  { code: 'zh', nativeLabel: '简体中文' },
  { code: 'fr', nativeLabel: 'Français' },
  { code: 'de', nativeLabel: 'Deutsch' },
  { code: 'ja', nativeLabel: '日本語' },
];

export interface TranslationDict {
  // Navigation
  navChat: string;
  navConversation: string;
  navContacts: string;
  navMundo: string;
  navProfile: string;
  back: string;
  close: string;
  cancel: string;
  confirm: string;
  save: string;
  saving: string;
  loading: string;
  retry: string;
  seeMore: string;
  seeLess: string;
  send: string;
  share: string;
  saved: string;
  like: string;
  repost: string;
  comment: string;
  open: string;
  connect: string;
  disconnect: string;
  switchAccount: string;
  signOut: string;
  allLanguages: string;
  contentLanguage: string;
  interfaceLanguage: string;
  settings: string;

  // Login & Connections
  loginHeadline: string;
  loginSubtitlePre: string;
  loginSubtitlePost: string;
  loginGuideButton: string;
  loginCardTitle: string;
  loginCardHint: string;
  loginComplementaryTitle: string;
  loginComplementaryDesc: string;
  loginPhotosRole: string;
  loginVideosRole: string;
  loginArticlesRole: string;
  loginForumsRole: string;
  connectIdentifierLabel: string;
  connectIdentifierHint: string;
  connectTwoStepOAuthHint: string;
  connectTwoStepPasswordHint: string;
  connectUsernameLabel: string;
  connectUsernameOrEmailLabel: string;
  connectPasswordLabel: string;
  connectBtnLogin: string;
  connectBtnConnect: string;
  connectBtnConnecting: string;
  connectCreateAccount: string;
  connectNoAccountTitle: string;
  connectNoAccountDesc: string;
  connectTitleMastodon: string;
  connectSubMastodon: string;
  connectTitlePixelfed: string;
  connectSubPixelfed: string;
  connectTitlePeerTube: string;
  connectSubPeerTube: string;
  connectTitleWriteFreely: string;
  connectSubWriteFreely: string;
  connectTitleLemmy: string;
  connectSubLemmy: string;

  // Guide modal
  guideTitle: string;
  guideSubtitle: string;
  guideSignupTitle: string;
  guideSignupSubtitle: string;
  guideOpenWebTitle: string;
  guideOpenWebBody: string;
  guideMasterKeyTitle: string;
  guideMasterKeyBody: string;
  guideStepsTitle: string;
  guideStep1: string;
  guideStep2: string;
  guideStep3: string;
  guideCreateNow: string;
  guideBackToGuide: string;
  guideAlreadyCreated: string;
  guideSignupHint: string;
  guideSignupDisclaimer: string;
  guideRegisterBtn: string;

  // Chat & Contacts
  chatPrivacyBanner: string;
  chatWelcomeGuidePrompt: string;
  chatDontShowAgain: string;
  chatFeaturedHeading: string;
  chatReadMore: string;
  chatSearchPlaceholder: string;
  chatNewDm: string;
  chatLoading: string;
  chatEmptyTitle: string;
  chatEmptySearch: string;
  chatEmptyDesc: string;
  chatStartBtn: string;
  chatViewContactsBtn: string;
  chatTypeHandleLabel: string;
  chatPeopleYouFollow: string;
  chatNoContactsYet: string;
  chatInputPlaceholder: string;
  chatSendFirst: string;
  chatYouPrefix: string;
  contactsTitle: string;
  contactsDiscover: string;
  contactsSubtitle: string;
  contactsCountSuffix: string;
  contactsSearchPlaceholder: string;
  contactsLoading: string;
  contactsEmptyTitle: string;
  contactsEmptyDesc: string;
  contactsSearchAction: string;
  contactsLoadMore: string;
  contactsOpenProfile: string;
  contactsDirectMessage: string;

  // Mundo Hub
  mundoTitle: string;
  mundoSubtitle: string;
  mundoMuralTitle: string;
  mundoMuralDesc: string;
  mundoVideosTitle: string;
  mundoVideosDesc: string;
  mundoForumsTitle: string;
  mundoForumsDesc: string;
  mundoSearchTitle: string;
  mundoSearchDesc: string;
  mundoSearchPlaceholder: string;
  searchAction: string;

  // Forums
  forumsTitle: string;
  forumsTabHot: string;
  forumsTabNew: string;
  forumsOfficialTitle: string;
  forumsOfficialSubtitle: string;
  forumsOfficialEmptyTitle: string;
  forumsOfficialEmptyDesc: string;
  forumsNewTopicBtn: string;
  forumsConnectRequiredTitle: string;
  forumsConnectRequiredDesc: string;
  forumsConnectRequiredBtn: string;
  forumsLoading: string;
  forumsEmpty: string;
  forumsEmptyDesc: string;
  forumsCommentsTitle: string;
  forumsNoComments: string;
  forumsReplyBtn: string;
  forumsWriteCommentPlaceholder: string;
  forumsReplyPlaceholder: string;
  forumsNewTopicTitle: string;
  forumsCommunityLabel: string;
  forumsCommunitySearchPlaceholder: string;
  forumsTopicTitleLabel: string;
  forumsTopicTitlePlaceholder: string;
  forumsTopicUrlLabel: string;
  forumsTopicBodyLabel: string;
  forumsTopicBodyPlaceholder: string;
  forumsPublishTopicBtn: string;
  forumsFilterTitle: string;
  forumsLoadMore: string;
  forumsOpenLink: string;
  forumsCommentSent: string;
  forumsTopicPublished: string;
  forumsAccountConnected: string;
  forumsAccountNotConnected: string;

  // Mural
  muralTitle: string;
  muralScopeFollowing: string;
  muralScopeGeneral: string;
  muralOptionsTitle: string;
  muralConnectionsTitle: string;
  muralAllConnected: string;
  muralComposerPlaceholder: string;
  muralPhotoBtn: string;
  muralWriteArticleBtn: string;
  muralPublishNote: string;
  muralPublishPhoto: string;
  muralLoading: string;
  muralEmptyTitle: string;
  muralEmptyDesc: string;
  muralEmptyLangDesc: string;
  muralClearLangFilter: string;
  muralRepostedBy: string;
  muralArticleTag: string;
  muralMinRead: string;
  muralReadFullArticle: string;
  muralCommentPlaceholder: string;
  muralArticleModalTitle: string;
  muralArticleTitlePlaceholder: string;
  muralArticleBodyPlaceholder: string;
  muralPublishArticleBtn: string;
  muralBlogLabel: string;
  muralArticleLockedTitle: string;
  muralArticleLockedDesc: string;
  muralArticleLockedBtn: string;

  // Post 3-dot overflow menu
  postMenuMore: string;
  postMenuCopyLink: string;
  postMenuLinkCopied: string;
  postMenuMuteUser: string;
  postMenuUserMuted: string;
  postMenuEdit: string;
  postMenuEditTitle: string;
  postMenuUpdated: string;
  postMenuDelete: string;
  postMenuDeleteConfirm: string;
  postMenuDeleted: string;

  // Videos
  videosTitle: string;
  videosPublishTitle: string;
  videosMyChannelTitle: string;
  videosShortsTitle: string;
  videosTabHome: string;
  videosTabSubscriptions: string;
  videosNavHome: string;
  videosNavPublish: string;
  videosNavShorts: string;
  videosNavYou: string;
  videosSearchPlaceholder: string;
  videosGo: string;
  videosCategoryPrefix: string;
  videosLanguagePrefix: string;
  videosViewAll: string;
  videosConnectTitle: string;
  videosConnectDesc: string;
  videosConnectBtn: string;
  videosLoading: string;
  videosEmptySub: string;
  videosEmptyGeneral: string;
  videosEmptySubDesc: string;
  videosEmptyGeneralDesc: string;
  videosSubscribe: string;
  videosSubscribed: string;
  videosViews: string;
  videosComments: string;
  videosNoComments: string;
  videosFilterModalTitle: string;
  videosPriorityLanguage: string;
  videosPriorityLanguageHint: string;
  videosExpandBtn: string;
  videosFilterInterest: string;
  videosFilterAll: string;
  videosShortsLoading: string;
  videosShortsEmpty: string;
  videosShortsEmptyDesc: string;
  videosOpenFullPlayer: string;
  videosUploadConnectTitle: string;
  videosUploadConnectDesc: string;
  videosUploadFileLabel: string;
  videosChooseFile: string;
  videosNoFileChosen: string;
  videosUploadTitleLabel: string;
  videosUploadTitlePlaceholder: string;
  videosUploadDescLabel: string;
  videosUploadDescPlaceholder: string;
  videosUploadChannelLabel: string;
  videosUploadCategoryLabel: string;
  videosUploadPrivacyLabel: string;
  videosUploadTagsLabel: string;
  videosUploadThumbLabel: string;
  videosUploadSending: string;
  videosUploadSubmit: string;
  videosUploadDesktopNotice: string;
  videosHistoryTitle: string;
  videosHistoryEmpty: string;
  videosMyVideosTitle: string;
  videosMyVideosEmpty: string;
  videosMyVideosUploadFirst: string;
  videosUploadNewShort: string;
  videosAccountNotConnected: string;

  // Search (Google-style)
  searchPlaceholder: string;
  searchTabPosts: string;
  searchTabPhotos: string;
  searchTabVideos: string;
  searchTabProfiles: string;
  searchTabTags: string;
  searchSearching: string;
  searchNoPosts: string;
  searchNoPhotos: string;
  searchNoVideos: string;
  searchNoProfiles: string;
  searchNoTags: string;
  searchBackToResults: string;
  searchViewPosts: string;
  searchFollow: string;
  searchFollowing: string;
  searchWeatherLoading: string;
  searchWeatherAllowLocation: string;
  searchWeatherUnavailable: string;
  searchWeatherClear: string;
  searchWeatherPartlyCloudy: string;
  searchWeatherCloudy: string;
  searchWeatherFog: string;
  searchWeatherRain: string;
  searchWeatherSnow: string;
  searchWeatherStorm: string;

  // Profile & Settings & About
  profileTitle: string;
  profileEditBtn: string;
  profilePostsStat: string;
  profileFollowingStat: string;
  profileFollowersStat: string;
  profileConnectionsTitle: string;
  profileConnectionsSummary: string;
  profilePrimaryBadge: string;
  profileNotConnected: string;
  profileMyPostsTab: string;
  profileSavedTab: string;
  profileLoadingPosts: string;
  profileNoPostsTitle: string;
  profileNoPostsDesc: string;
  profileLoadingSaved: string;
  profileNoSavedTitle: string;
  profileNoSavedDesc: string;
  profileSavedVideosHeading: string;
  profileSavedPostsHeading: string;
  profileEditModalTitle: string;
  profileAvatarLabel: string;
  profileHeaderLabel: string;
  profileDisplayNameLabel: string;
  profileBioLabel: string;
  profileLinksLabel: string;
  profileLinkNamePlaceholder: string;
  profileLinkValuePlaceholder: string;
  profileSaveChanges: string;
  profileSignOutMastodonConfirm: string;
  profileConfirmSignOut: string;
  profileMessageBtn: string;

  settingsTitle: string;
  settingsAppearance: string;
  settingsThemeLight: string;
  settingsThemeDark: string;
  settingsThemeSystem: string;
  settingsFontSize: string;
  settingsFontCurrent: string;
  settingsFontReset: string;
  settingsFontSampleText: string;
  shortsReadMore: string;
  shortsHideDesc: string;
  videosCreatorVideosTitle: string;
  videosLikedToast: string;
  videosUnlikedToast: string;
  settingsConnections: string;
  settingsGuideTermsTitle: string;
  settingsGuideTermsSubtitle: string;
  settingsAboutTitle: string;
  settingsAboutSubtitle: string;
  settingsSignOutAll: string;
  settingsSignOutAllConfirm: string;
  settingsSignOutAllBtn: string;

  settingsAutoTranslateTitle: string;
  settingsAutoTranslateDesc: string;
  settingsShowSensitiveTitle: string;
  settingsShowSensitiveDesc: string;
  sensitiveContentTapToView: string;
  sensitiveContentHide: string;
  openExternally: string;
  readerBlockedHint: string;
  translateAction: string;
  translatedBadge: string;
  translatingLabel: string;
  viewOriginal: string;
  viewTranslation: string;
  dontShowAgain: string;
  muralShoppingTipText: string;
  muralShoppingTipLink: string;
  replyingToLabel: string;
  searchTabAll: string;
  searchTabNews: string;
  searchTabImages: string;
  searchTabShopping: string;
  searchTrendingLabel: string;
  searchResultsFor: string;
  searchNoExactPrefix: string;
  searchRelatedHeading: string;
  searchReadContent: string;
  searchShoppingBannerText: string;
  searchShoppingBannerLink: string;
  searchShoppingEmptyFor: string;

  aboutVersion: string;
  aboutInstitutionalText: string;
  aboutContactLabel: string;
  aboutCommunityBtn: string;
  aboutCoffeeBtn: string;
}

const PT_BR: TranslationDict = {
  navChat: 'Messenger',
  navConversation: 'Conversa',
  navContacts: 'Contatos',
  navMundo: 'Mundo',
  navProfile: 'Perfil',
  back: 'Voltar',
  close: 'Fechar',
  cancel: 'Cancelar',
  confirm: 'Confirmar',
  save: 'Salvar',
  saving: 'Salvando...',
  loading: 'Carregando...',
  retry: 'Tentar novamente',
  seeMore: 'Ver mais',
  seeLess: 'Ver menos',
  send: 'Enviar',
  share: 'Compartilhar',
  saved: 'Salvo',
  like: 'Curtir',
  repost: 'Repostar',
  comment: 'Comentar',
  open: 'Abrir',
  connect: 'Conectar',
  disconnect: 'Desconectar',
  switchAccount: 'Trocar conta',
  signOut: 'Sair',
  allLanguages: 'Todos os idiomas',
  contentLanguage: 'Preferência de idioma',
  interfaceLanguage: 'Idioma da interface',
  settings: 'Configurações',

  loginHeadline: 'Seu cliente unificado do Fediverso',
  loginSubtitlePre: 'Conecte sua conta',
  loginSubtitlePost: 'para liberar Chat, Contatos, Mural, Vídeos, Busca e Perfil em um só lugar.',
  loginGuideButton: 'O que é o Fediverso e como criar uma conta',
  loginCardTitle: 'Entrar com Mastodon',
  loginCardHint:
    'Informe seu endereço completo do Fediverso (ex.: seunome@mastodon.social) ou apenas o nome do servidor.',
  loginComplementaryTitle: 'Conexões complementares',
  loginComplementaryDesc:
    'Depois de entrar, você pode conectar opcionalmente no Perfil suas contas de Pixelfed, PeerTube, WriteFreely e Lemmy.',
  loginPhotosRole: 'Fotos',
  loginVideosRole: 'Vídeos',
  loginArticlesRole: 'Artigos',
  loginForumsRole: 'Fóruns',
  connectIdentifierLabel: 'Seu endereço completo do Fediverso (ou nome do servidor)',
  connectIdentifierHint: 'Ex: seunome@mastodon.social ou mastodon.social',
  connectTwoStepOAuthHint:
    'Passo 1: Informe seu endereço ou servidor. Passo 2: Você será levado à tela segura do seu servidor para digitar sua senha e autorizar o acesso ao Dora Social.',
  connectTwoStepPasswordHint:
    'Passo 1: Informe seu endereço completo ou servidor. Passo 2: Digite sua senha abaixo para autorizar o acesso seguro ao Dora Social.',
  connectUsernameLabel: 'Usuário',
  connectUsernameOrEmailLabel: 'Usuário ou e-mail',
  connectPasswordLabel: 'Senha da conta',
  connectBtnLogin: 'Entrar',
  connectBtnConnect: 'Conectar Conta',
  connectBtnConnecting: 'Conectando...',
  connectCreateAccount: 'Criar Conta',
  connectNoAccountTitle: 'Ainda não tem uma conta?',
  connectNoAccountDesc: 'Veja servidores abertos e crie gratuitamente em poucos minutos.',
  connectTitleMastodon: 'Conectar Mastodon',
  connectSubMastodon: 'Conta principal para Chat, Contatos, Mural, Busca e Perfil',
  connectTitlePixelfed: 'Conectar Pixelfed',
  connectSubPixelfed: 'Integre suas fotos e galerias ao Mural e publique imagens',
  connectTitlePeerTube: 'Conectar PeerTube',
  connectSubPeerTube: 'Assista, publique vídeos e acompanhe seus canais inscritos',
  connectTitleWriteFreely: 'Conectar WriteFreely',
  connectSubWriteFreely: 'Escreva e publique artigos longos diretamente no Mural',
  connectTitleLemmy: 'Conectar Lemmy',
  connectSubLemmy: 'Vote, comente e crie novos tópicos nas comunidades de Fóruns',

  guideTitle: 'O que é o Fediverso?',
  guideSubtitle: 'Guia rápido para começar no Dora Social',
  guideSignupTitle: 'Criar Conta',
  guideSignupSubtitle: 'Escolha um servidor aberto para se cadastrar gratuitamente',
  guideOpenWebTitle: 'Uma internet aberta, sem anúncios',
  guideOpenWebBody:
    'O Fediverso é uma rede social aberta formada por servidores independentes que conversam entre si — exatamente como acontece com e-mail. Você acompanha pessoas e conteúdos em ordem cronológica, sem algoritmos manipulando seu feed e sem propagandas.',
  guideMasterKeyTitle: 'Mastodon como sua chave mestra',
  guideMasterKeyBody:
    'Sua conta Mastodon libera o Dora Social inteiro: Chat, Contatos, Mural, Fóruns, Busca e Perfil. Depois, quando quiser, você pode adicionar suas Conexões Complementares (instâncias de Vídeos, Fotos, Artigos e Fóruns).',
  guideStepsTitle: 'Como entrar em 3 passos simples',
  guideStep1: 'Toque em Criar Conta e escolha um servidor aberto (ex.: mastodon.social).',
  guideStep2: 'Conclua seu cadastro gratuito na aba que será aberta.',
  guideStep3: 'Volte ao Dora Social, digite seu endereço (ex.: seunome@mastodon.social) e toque em Entrar!',
  guideCreateNow: 'Criar Conta',
  guideBackToGuide: 'Voltar ao guia',
  guideAlreadyCreated: 'Já criei minha conta',
  guideSignupHint:
    'Toque em qualquer servidor abaixo para abrir a página oficial de cadastro em uma aba segura. Depois de criar sua conta, volte aqui para entrar.',
  guideSignupDisclaimer:
    'As opções abaixo são apenas sugestões de servidores abertos para começar. O Fediverso possui milhares de outras comunidades — você pode pesquisar e escolher qualquer outra instância se preferir.',
  guideRegisterBtn: 'Criar Conta',

  chatPrivacyBanner:
    'Mensagens privadas via Fediverso (sem criptografia de ponta a ponta — evite dados sensíveis).',
  chatWelcomeGuidePrompt:
    'É novo no Dora Social? Aprenda a usar todas as funções e conheça os termos clicando aqui.',
  chatDontShowAgain: 'Não mostrar esta mensagem novamente',
  chatFeaturedHeading: 'Destaque',
  chatReadMore: 'Leia mais',
  chatSearchPlaceholder: 'Buscar conversas...',
  chatNewDm: 'Nova mensagem direta',
  chatLoading: 'Carregando conversas...',
  chatEmptyTitle: 'Nenhuma mensagem direta ainda',
  chatEmptySearch: 'Nenhuma conversa encontrada',
  chatEmptyDesc: 'Suas conversas privadas aparecerão aqui assim que você iniciar um bate-papo.',
  chatStartBtn: 'Iniciar conversa',
  chatViewContactsBtn: 'Ver Contatos',
  chatTypeHandleLabel: 'Digite o @usuário completo',
  chatPeopleYouFollow: 'Pessoas que você segue',
  chatNoContactsYet: 'Nenhum contato carregado ainda.',
  chatInputPlaceholder: 'Digite uma mensagem direta...',
  chatSendFirst: 'Envie a primeira mensagem direta para',
  chatYouPrefix: 'Você',
  contactsTitle: 'Contatos',
  contactsDiscover: 'Descobrir',
  contactsSubtitle: 'Pessoas que você segue',
  contactsCountSuffix: 'contas',
  contactsSearchPlaceholder: 'Buscar por nome ou @usuário',
  contactsLoading: 'Carregando contas que você segue...',
  contactsEmptyTitle: 'Você ainda não segue nenhuma conta',
  contactsEmptyDesc: 'Use a Busca para encontrar e seguir novos perfis.',
  contactsSearchAction: 'Explorar perfis',
  contactsLoadMore: 'Carregar mais contatos',
  contactsOpenProfile: 'Abrir perfil',
  contactsDirectMessage: 'Mensagem direta',

  mundoTitle: 'Mundo',
  mundoSubtitle: 'Mural, vídeos, fóruns e descoberta',
  mundoMuralTitle: 'Mural',
  mundoMuralDesc: 'Notas, artigos e fotos em ordem cronológica',
  mundoVideosTitle: 'Vídeos',
  mundoVideosDesc: 'Assista, explore vídeos curtos e acompanhe seus canais',
  mundoForumsTitle: 'Fóruns',
  mundoForumsDesc: 'Discussões temáticas, comunidades e debates abertos',
  mundoSearchTitle: 'Busca',
  mundoSearchDesc: 'Encontre posts, fotos, vídeos, perfis e tags',
  mundoSearchPlaceholder: 'Buscar posts, fotos, vídeos, @perfis ou #tags...',
  searchAction: 'Buscar',

  forumsTitle: 'Fóruns',
  forumsTabHot: 'Em Alta',
  forumsTabNew: 'Recentes',
  forumsOfficialTitle: 'Espaço Dora Social',
  forumsOfficialSubtitle: 'Sugestões, Dúvidas e Novidades',
  forumsOfficialEmptyTitle: 'Comunidade oficial pronta para começar',
  forumsOfficialEmptyDesc:
    'Este é o espaço dedicado a sugestões, dúvidas e novidades do Dora Social. Conecte sua conta de Fóruns para iniciar o primeiro tópico ou acompanhar as discussões assim que forem publicadas.',
  forumsNewTopicBtn: 'Novo Tópico',
  forumsConnectRequiredTitle: 'Conecte sua conta de Fóruns para participar',
  forumsConnectRequiredDesc:
    'A leitura dos fóruns é aberta para todos. Para votar, comentar ou abrir novos tópicos, conecte ou crie uma conta de Fóruns.',
  forumsConnectRequiredBtn: 'Conectar ou criar conta de Fóruns',
  forumsLoading: 'Carregando discussões...',
  forumsEmpty: 'Nenhum tópico encontrado',
  forumsEmptyDesc: 'Tente mudar a aba ou o idioma na engrenagem superior.',
  forumsCommentsTitle: 'Comentários',
  forumsNoComments: 'Nenhum comentário neste tópico ainda. Seja o primeiro a participar!',
  forumsReplyBtn: 'Responder',
  forumsWriteCommentPlaceholder: 'Escreva um comentário...',
  forumsReplyPlaceholder: 'Escreva sua resposta...',
  forumsNewTopicTitle: 'Novo Tópico',
  forumsCommunityLabel: 'Comunidade',
  forumsCommunitySearchPlaceholder: 'Buscar comunidade...',
  forumsTopicTitleLabel: 'Título do tópico *',
  forumsTopicTitlePlaceholder: 'Sobre o que você quer conversar?',
  forumsTopicUrlLabel: 'Link (opcional)',
  forumsTopicBodyLabel: 'Texto da discussão',
  forumsTopicBodyPlaceholder: 'Escreva sua mensagem, dúvida ou sugestão...',
  forumsPublishTopicBtn: 'Publicar Tópico',
  forumsFilterTitle: 'Opções de Fóruns',
  forumsLoadMore: 'Carregar mais tópicos',
  forumsOpenLink: 'Abrir link externo',
  forumsCommentSent: 'Comentário publicado!',
  forumsTopicPublished: 'Tópico publicado!',
  forumsAccountConnected: 'Conta de Fóruns conectada',
  forumsAccountNotConnected: 'Leitura aberta · Conecte uma conta para votar e comentar',

  muralTitle: 'Mural',
  muralScopeFollowing: 'Seguindo',
  muralScopeGeneral: 'Explorar',
  muralOptionsTitle: 'Opções do Mural',
  muralConnectionsTitle: 'Conexões complementares',
  muralAllConnected: 'Todas as contas complementares já estão conectadas.',
  muralComposerPlaceholder: 'Compartilhe uma nota ou legenda para sua foto...',
  muralPhotoBtn: 'Foto',
  muralWriteArticleBtn: 'Artigo',
  muralPublishNote: 'Publicar Nota',
  muralPublishPhoto: 'Publicar Foto',
  muralLoading: 'Carregando Mural...',
  muralEmptyTitle: 'Nenhuma publicação por aqui ainda',
  muralEmptyDesc: 'Experimente alternar para Explorar ou criar uma nova publicação.',
  muralEmptyLangDesc: 'Nenhuma publicação encontrada no idioma selecionado.',
  muralClearLangFilter: 'Mostrar todos os idiomas',
  muralRepostedBy: 'Repostado por',
  muralArticleTag: 'Artigo',
  muralMinRead: 'min de leitura',
  muralReadFullArticle: 'Ler artigo completo',
  muralCommentPlaceholder: 'Escreva um comentário...',
  muralArticleModalTitle: 'Escrever Artigo',
  muralArticleTitlePlaceholder: 'Título do artigo',
  muralArticleBodyPlaceholder: 'Escreva seu artigo completo aqui...',
  muralPublishArticleBtn: 'Publicar Artigo',
  muralBlogLabel: 'Blog / Coleção',
  muralArticleLockedTitle: 'Conecte uma conta de Artigos para publicar',
  muralArticleLockedDesc:
    'Para escrever e publicar artigos longos com formatação dedicada, conecte ou crie uma conta de blog compatível (WriteFreely).',
  muralArticleLockedBtn: 'Conectar ou criar conta de Artigos',

  postMenuMore: 'Mais opções',
  postMenuCopyLink: 'Copiar link',
  postMenuLinkCopied: 'Link copiado!',
  postMenuMuteUser: 'Silenciar usuário',
  postMenuUserMuted: 'Usuário silenciado.',
  postMenuEdit: 'Editar postagem',
  postMenuEditTitle: 'Editar postagem',
  postMenuUpdated: 'Postagem atualizada!',
  postMenuDelete: 'Excluir postagem',
  postMenuDeleteConfirm: 'Deseja excluir esta postagem permanentemente?',
  postMenuDeleted: 'Postagem excluída.',

  videosTitle: 'Vídeos',
  videosPublishTitle: 'Publicar Vídeo',
  videosMyChannelTitle: 'Meu Canal',
  videosShortsTitle: 'Fluxo',
  videosTabHome: 'Início',
  videosTabSubscriptions: 'Inscrições',
  videosNavHome: 'Início',
  videosNavPublish: 'Publicar',
  videosNavShorts: 'Fluxo',
  videosNavYou: 'Você',
  videosSearchPlaceholder: 'Buscar vídeos...',
  videosGo: 'Ir',
  videosCategoryPrefix: 'Categoria',
  videosLanguagePrefix: 'Idioma',
  videosViewAll: 'Limpar filtros',
  videosConnectTitle: 'Conecte sua conta de vídeos',
  videosConnectDesc: 'Acompanhe seus canais favoritos, publique novos vídeos e sincronize suas inscrições.',
  videosConnectBtn: 'Conectar Conta',
  videosLoading: 'Carregando vídeos...',
  videosEmptySub: 'Nenhum vídeo nas suas inscrições ainda',
  videosEmptyGeneral: 'Nenhum vídeo encontrado',
  videosEmptySubDesc: 'Explore a aba Início para descobrir canais e se inscrever.',
  videosEmptyGeneralDesc: 'Tente alterar a categoria ou o idioma na engrenagem superior.',
  videosSubscribe: 'Inscrever-se',
  videosSubscribed: 'Inscrito',
  videosViews: 'visualizações',
  videosComments: 'Comentários',
  videosNoComments: 'Nenhum comentário neste vídeo ainda.',
  videosFilterModalTitle: 'Preferências de Conteúdo',
  videosPriorityLanguage: 'Preferência de idioma',
  videosPriorityLanguageHint: 'Vídeos neste idioma e categoria aparecem primeiro. Outros vêm em seguida.',
  videosExpandBtn: 'Expandir',
  videosFilterInterest: 'Categoria / Interesse',
  videosFilterAll: 'Todos',
  videosShortsLoading: 'Carregando vídeos...',
  videosShortsEmpty: 'Nenhum vídeo encontrado',
  videosShortsEmptyDesc: 'Tente alterar a categoria ou o idioma prioritário nas preferências.',
  videosOpenFullPlayer: 'Abrir detalhes',
  videosUploadConnectTitle: 'Conecte sua conta para publicar vídeos',
  videosUploadConnectDesc: 'Envie vídeos diretamente do seu aparelho com título, categoria, tags e miniatura.',
  videosUploadFileLabel: 'Arquivo de vídeo *',
  videosChooseFile: 'Escolher arquivo',
  videosNoFileChosen: 'Nenhum arquivo escolhido',
  videosUploadTitleLabel: 'Título *',
  videosUploadTitlePlaceholder: 'Título do seu vídeo',
  videosUploadDescLabel: 'Descrição',
  videosUploadDescPlaceholder: 'Conte sobre o vídeo...',
  videosUploadChannelLabel: 'Canal',
  videosUploadCategoryLabel: 'Categoria',
  videosUploadPrivacyLabel: 'Privacidade',
  videosUploadTagsLabel: 'Tags (até 5, separadas por vírgula)',
  videosUploadThumbLabel: 'Miniatura (opcional)',
  videosUploadSending: 'Enviando vídeo...',
  videosUploadSubmit: 'Publicar Vídeo',
  videosUploadDesktopNotice:
    'Para configurações avançadas de envio e edição, acesse o Dora Social na versão Desktop.',
  videosHistoryTitle: 'Histórico de visualização',
  videosHistoryEmpty: 'Os vídeos que você assistir aparecerão aqui.',
  videosMyVideosTitle: 'Meus vídeos publicados',
  videosMyVideosEmpty: 'Você ainda não publicou nenhum vídeo.',
  videosMyVideosUploadFirst: 'Publicar primeiro vídeo',
  videosUploadNewShort: '+ Enviar novo',
  videosAccountNotConnected: 'Conta de vídeos não conectada',

  searchPlaceholder: 'Pesquisar posts, fotos, vídeos, @perfis ou #tags...',
  searchTabPosts: 'Posts',
  searchTabPhotos: 'Fotos',
  searchTabVideos: 'Vídeos',
  searchTabProfiles: 'Perfis',
  searchTabTags: 'Tags',
  searchSearching: 'Buscando...',
  searchNoPosts: 'Nenhum post encontrado para',
  searchNoPhotos: 'Nenhuma foto encontrada para',
  searchNoVideos: 'Nenhum vídeo encontrado para',
  searchNoProfiles: 'Nenhum perfil encontrado para',
  searchNoTags: 'Nenhuma tag encontrada para',
  searchBackToResults: 'Voltar aos resultados',
  searchViewPosts: 'Ver posts',
  searchFollow: 'Seguir',
  searchFollowing: 'Seguindo',
  searchWeatherLoading: 'Obtendo previsão local...',
  searchWeatherAllowLocation: 'Ativar localização para ver o clima',
  searchWeatherUnavailable: 'Clima indisponível sem localização',
  searchWeatherClear: 'Céu limpo',
  searchWeatherPartlyCloudy: 'Parcialmente nublado',
  searchWeatherCloudy: 'Nublado',
  searchWeatherFog: 'Neblina',
  searchWeatherRain: 'Chuva',
  searchWeatherSnow: 'Neve',
  searchWeatherStorm: 'Tempestade',

  profileTitle: 'Perfil',
  profileEditBtn: 'Editar Perfil',
  profilePostsStat: 'Postagens',
  profileFollowingStat: 'Seguindo',
  profileFollowersStat: 'Seguidores',
  profileConnectionsTitle: 'Contas Conectadas',
  profileConnectionsSummary: 'redes conectadas · Gerenciar ou criar conta',
  profilePrimaryBadge: 'Principal',
  profileNotConnected: 'Não conectado',
  profileMyPostsTab: 'Minhas Postagens',
  profileSavedTab: 'Salvos',
  profileLoadingPosts: 'Carregando suas publicações...',
  profileNoPostsTitle: 'Nenhuma publicação recente',
  profileNoPostsDesc: 'Publique notas, artigos ou fotos pelo Mural na aba Mundo.',
  profileLoadingSaved: 'Carregando itens salvos...',
  profileNoSavedTitle: 'Nenhum item salvo ainda',
  profileNoSavedDesc: 'Salve notas, artigos, fotos ou vídeos para reler e assistir quando quiser.',
  profileSavedVideosHeading: 'Vídeos salvos',
  profileSavedPostsHeading: 'Notas, artigos e fotos salvas',
  profileEditModalTitle: 'Editar Perfil',
  profileAvatarLabel: 'Foto de perfil',
  profileHeaderLabel: 'Imagem de capa',
  profileDisplayNameLabel: 'Nome de exibição',
  profileBioLabel: 'Biografia',
  profileLinksLabel: 'Links externos (até 4)',
  profileLinkNamePlaceholder: 'Rótulo (ex.: Site)',
  profileLinkValuePlaceholder: 'https://...',
  profileSaveChanges: 'Salvar alterações',
  profileSignOutMastodonConfirm: 'Sair do Mastodon voltará para a tela inicial de login.',
  profileConfirmSignOut: 'Confirmar saída',
  profileMessageBtn: 'Mensagem',

  settingsTitle: 'Configurações',
  settingsAppearance: 'Aparência',
  settingsThemeLight: 'Claro',
  settingsThemeDark: 'Escuro',
  settingsThemeSystem: 'Sistema',
  settingsFontSize: 'Tamanho da Fonte',
  settingsFontCurrent: 'Atual',
  settingsFontReset: 'Padrão',
  settingsFontSampleText:
    'Este é um exemplo de como o tamanho do texto aparecerá nas suas notas, artigos e comentários.',
  shortsReadMore: 'Leia mais',
  shortsHideDesc: 'Ocultar',
  videosCreatorVideosTitle: 'Vídeos publicados',
  videosLikedToast: 'Vídeo curtido ✓',
  videosUnlikedToast: 'Curtida removida',
  settingsConnections: 'Conexões do Fediverso',
  settingsGuideTermsTitle: 'Guia do Dora Social & Termos de Uso',
  settingsGuideTermsSubtitle: 'Como usar o app, privacidade e responsabilidade',
  settingsAboutTitle: 'Sobre o Dora Social',
  settingsAboutSubtitle: 'Versão 1.0 · Institucional e apoio',
  settingsSignOutAll: 'Desconectar todas as contas',
  settingsSignOutAllConfirm: 'Isso desconectará todas as suas contas conectadas neste dispositivo.',
  settingsSignOutAllBtn: 'Confirmar e sair',

  settingsAutoTranslateTitle: 'Traduzir todo o conteúdo automaticamente',
  settingsAutoTranslateDesc: 'Traduz posts, fóruns, buscas e títulos de vídeos visíveis para o idioma do app.',
  settingsShowSensitiveTitle: 'Exibir conteúdo sensível automaticamente',
  settingsShowSensitiveDesc: 'Quando desligado, fotos e avisos de conteúdo sensível ficam desfocados até você tocar.',
  sensitiveContentTapToView: 'Conteúdo sensível • Toque para visualizar',
  sensitiveContentHide: 'Ocultar',
  openExternally: 'Abrir no navegador',
  readerBlockedHint: 'Se o site bloquear exibição interna, abra no navegador externo.',
  translateAction: 'Traduzir',
  translatedBadge: 'Traduzido',
  translatingLabel: 'Traduzindo...',
  viewOriginal: 'Ver original',
  viewTranslation: 'Ver tradução',
  dontShowAgain: 'Não mostrar novamente',
  muralShoppingTipText:
    'Dica: Adicione a hashtag #shoppingdora ao divulgar livros, produtos ou serviços para que apareçam na aba Shopping da Busca.',
  muralShoppingTipLink: 'Saiba mais no Guia',
  replyingToLabel: 'Respondendo a',
  searchTabAll: 'Tudo',
  searchTabNews: 'Notícias',
  searchTabImages: 'Imagens',
  searchTabShopping: 'Shopping',
  searchTrendingLabel: 'Em alta no Fediverso',
  searchResultsFor: 'Resultados para:',
  searchNoExactPrefix: 'Nenhum resultado exato encontrado para',
  searchRelatedHeading: 'Resultados relacionados do Fediverso',
  searchReadContent: 'Ler conteúdo',
  searchShoppingBannerText:
    'A aba Shopping cruza sua busca com anúncios de livros, produtos e serviços marcados com #shoppingdora no Fediverso.',
  searchShoppingBannerLink: 'Saiba mais no Guia',
  searchShoppingEmptyFor: 'Nenhum item encontrado com #shoppingdora para',

  aboutVersion: 'Versão 1.0',
  aboutInstitutionalText:
    'O aplicativo Dora Social foi idealizado no Brasil pelo antropólogo Nino Rhamos com o objetivo único de facilitar o acesso e a integração de contas no Fediverso. É totalmente gratuito, livre de anúncios e sem rastreamento de dados.',
  aboutContactLabel: 'Contato',
  aboutCommunityBtn: 'Comunidade de Sugestões e Suporte',
  aboutCoffeeBtn: 'Pague um café e ajude a manter o Dora Social',
};

const EN: TranslationDict = {
  navChat: 'Messenger',
  navConversation: 'Conversation',
  navContacts: 'Contacts',
  navMundo: 'World',
  navProfile: 'Profile',
  back: 'Back',
  close: 'Close',
  cancel: 'Cancel',
  confirm: 'Confirm',
  save: 'Save',
  saving: 'Saving...',
  loading: 'Loading...',
  retry: 'Try again',
  seeMore: 'Load more',
  seeLess: 'Show less',
  send: 'Send',
  share: 'Share',
  saved: 'Saved',
  like: 'Like',
  repost: 'Repost',
  comment: 'Comment',
  open: 'Open',
  connect: 'Connect',
  disconnect: 'Disconnect',
  switchAccount: 'Switch account',
  signOut: 'Sign out',
  allLanguages: 'All languages',
  contentLanguage: 'Language preference',
  interfaceLanguage: 'Interface language',
  settings: 'Settings',

  loginHeadline: 'Your unified Fediverse client',
  loginSubtitlePre: 'Sign in with your',
  loginSubtitlePost: 'account to unlock Chat, Contacts, Wall, Videos, Search, and Profile in one place.',
  loginGuideButton: 'What is the Fediverse & how to create an account',
  loginCardTitle: 'Sign in with Mastodon',
  loginCardHint:
    'Enter your full Fediverse address (e.g. yourname@mastodon.social) or just your server name.',
  loginComplementaryTitle: 'Complementary connections',
  loginComplementaryDesc:
    'After signing in, you can optionally connect your Pixelfed, PeerTube, WriteFreely, and Lemmy accounts in Profile.',
  loginPhotosRole: 'Photos',
  loginVideosRole: 'Videos',
  loginArticlesRole: 'Articles',
  loginForumsRole: 'Forums',
  connectIdentifierLabel: 'Your full Fediverse address (or server name)',
  connectIdentifierHint: 'e.g. yourname@mastodon.social or mastodon.social',
  connectTwoStepOAuthHint:
    'Step 1: Enter your address or server. Step 2: You will be taken to your server’s secure screen to enter your password and authorize access to Dora Social.',
  connectTwoStepPasswordHint:
    'Step 1: Enter your full address or server. Step 2: Enter your password below to securely authorize access to Dora Social.',
  connectUsernameLabel: 'Username',
  connectUsernameOrEmailLabel: 'Username or email',
  connectPasswordLabel: 'Account password',
  connectBtnLogin: 'Sign in',
  connectBtnConnect: 'Connect Account',
  connectBtnConnecting: 'Connecting...',
  connectCreateAccount: 'Create Account',
  connectNoAccountTitle: "Don't have an account yet?",
  connectNoAccountDesc: 'Browse open servers and register for free in minutes.',
  connectTitleMastodon: 'Connect Mastodon',
  connectSubMastodon: 'Primary account for Chat, Contacts, Wall, Search, and Profile',
  connectTitlePixelfed: 'Connect Pixelfed',
  connectSubPixelfed: 'Bring your photos and galleries to the Wall and publish images',
  connectTitlePeerTube: 'Connect PeerTube',
  connectSubPeerTube: 'Watch, upload videos, and follow your subscribed channels',
  connectTitleWriteFreely: 'Connect WriteFreely',
  connectSubWriteFreely: 'Write and publish long-form articles directly to the Wall',
  connectTitleLemmy: 'Connect Lemmy',
  connectSubLemmy: 'Vote, comment, and start new topics in Forum communities',

  guideTitle: 'What is the Fediverse?',
  guideSubtitle: 'Quick guide to get started on Dora Social',
  guideSignupTitle: 'Create Account',
  guideSignupSubtitle: 'Pick an open server to register for free',
  guideOpenWebTitle: 'An open internet, free of ads',
  guideOpenWebBody:
    'The Fediverse is an open social network made of independent servers that talk to each other — just like email. Follow people in chronological order, without algorithmic manipulation or ads.',
  guideMasterKeyTitle: 'Mastodon as your master key',
  guideMasterKeyBody:
    'Your Mastodon account unlocks all of Dora Social: Chat, Contacts, Wall, Forums, Search, and Profile. Later, whenever you want, you can add your Complementary Connections (Video, Photo, Article, and Forum instances).',
  guideStepsTitle: 'Get started in 3 simple steps',
  guideStep1: 'Tap Create Account and choose an open server (e.g. mastodon.social).',
  guideStep2: 'Complete your free sign-up in the tab that opens.',
  guideStep3: 'Return to Dora Social, type your address (e.g. yourname@mastodon.social), and tap Sign in!',
  guideCreateNow: 'Create Account',
  guideBackToGuide: 'Back to guide',
  guideAlreadyCreated: 'I created my account',
  guideSignupHint:
    'Tap any server below to open its official sign-up page in a safe tab. Once registered, come back here to sign in.',
  guideSignupDisclaimer:
    'The options below are just suggested open servers to get started. The Fediverse has thousands of other communities — you can search and pick any other instance if you prefer.',
  guideRegisterBtn: 'Create Account',

  chatPrivacyBanner:
    'Private messages via the Fediverse (not end-to-end encrypted — avoid sensitive data).',
  chatWelcomeGuidePrompt:
    'New to Dora Social? Learn how to use all features and read the terms by tapping here.',
  chatDontShowAgain: "Don't show this message again",
  chatFeaturedHeading: 'Highlight',
  chatReadMore: 'Read more',
  chatSearchPlaceholder: 'Search conversations...',
  chatNewDm: 'New direct message',
  chatLoading: 'Loading conversations...',
  chatEmptyTitle: 'No direct messages yet',
  chatEmptySearch: 'No conversations found',
  chatEmptyDesc: 'Your private conversations will appear here as soon as you start chatting.',
  chatStartBtn: 'Start chat',
  chatViewContactsBtn: 'View Contacts',
  chatTypeHandleLabel: 'Enter full @handle',
  chatPeopleYouFollow: 'People you follow',
  chatNoContactsYet: 'No contacts loaded yet.',
  chatInputPlaceholder: 'Type a direct message...',
  chatSendFirst: 'Send the first direct message to',
  chatYouPrefix: 'You',
  contactsTitle: 'Contacts',
  contactsDiscover: 'Discover',
  contactsSubtitle: 'People you follow',
  contactsCountSuffix: 'accounts',
  contactsSearchPlaceholder: 'Search by name or @handle',
  contactsLoading: 'Loading people you follow...',
  contactsEmptyTitle: "You don't follow any accounts yet",
  contactsEmptyDesc: 'Use Search to find and follow new profiles.',
  contactsSearchAction: 'Explore profiles',
  contactsLoadMore: 'Load more contacts',
  contactsOpenProfile: 'Open profile',
  contactsDirectMessage: 'Direct message',

  mundoTitle: 'World',
  mundoSubtitle: 'Wall, videos, forums, and discovery',
  mundoMuralTitle: 'Wall',
  mundoMuralDesc: 'Notes, articles, and photos in chronological order',
  mundoVideosTitle: 'Videos',
  mundoVideosDesc: 'Watch, explore vertical shorts, and follow channels',
  mundoForumsTitle: 'Forums',
  mundoForumsDesc: 'Themed communities, discussions, and open threads',
  mundoSearchTitle: 'Search',
  mundoSearchDesc: 'Find posts, photos, videos, profiles, and tags',
  mundoSearchPlaceholder: 'Search posts, photos, videos, @profiles or #tags...',
  searchAction: 'Search',

  forumsTitle: 'Forums',
  forumsTabHot: 'Trending',
  forumsTabNew: 'Recent',
  forumsOfficialTitle: 'Dora Social Space',
  forumsOfficialSubtitle: 'Suggestions, Questions & News',
  forumsOfficialEmptyTitle: 'Official community ready to begin',
  forumsOfficialEmptyDesc:
    'This is the dedicated space for Dora Social suggestions, questions, and updates. Connect your Forums account to start the first topic or follow discussions as they appear.',
  forumsNewTopicBtn: 'New Topic',
  forumsConnectRequiredTitle: 'Connect your Forums account to participate',
  forumsConnectRequiredDesc:
    'Reading forums is open to everyone. To vote, comment, or create new topics, connect or create a Forums account.',
  forumsConnectRequiredBtn: 'Connect or create Forums account',
  forumsLoading: 'Loading discussions...',
  forumsEmpty: 'No topics found',
  forumsEmptyDesc: 'Try switching tabs or changing the language filter in the top gear menu.',
  forumsCommentsTitle: 'Comments',
  forumsNoComments: 'No comments on this topic yet. Be the first to join!',
  forumsReplyBtn: 'Reply',
  forumsWriteCommentPlaceholder: 'Write a comment...',
  forumsReplyPlaceholder: 'Write your reply...',
  forumsNewTopicTitle: 'New Topic',
  forumsCommunityLabel: 'Community',
  forumsCommunitySearchPlaceholder: 'Search community...',
  forumsTopicTitleLabel: 'Topic title *',
  forumsTopicTitlePlaceholder: 'What would you like to discuss?',
  forumsTopicUrlLabel: 'Link (optional)',
  forumsTopicBodyLabel: 'Discussion text',
  forumsTopicBodyPlaceholder: 'Write your message, question, or suggestion...',
  forumsPublishTopicBtn: 'Publish Topic',
  forumsFilterTitle: 'Forums Options',
  forumsLoadMore: 'Load more topics',
  forumsOpenLink: 'Open external link',
  forumsCommentSent: 'Comment published!',
  forumsTopicPublished: 'Topic published!',
  forumsAccountConnected: 'Forums account connected',
  forumsAccountNotConnected: 'Open reading · Connect an account to vote and comment',

  muralTitle: 'Wall',
  muralScopeFollowing: 'Following',
  muralScopeGeneral: 'Explore',
  muralOptionsTitle: 'Wall Options',
  muralConnectionsTitle: 'Complementary accounts',
  muralAllConnected: 'All complementary accounts are already connected.',
  muralComposerPlaceholder: 'Share a note or photo caption...',
  muralPhotoBtn: 'Photo',
  muralWriteArticleBtn: 'Article',
  muralPublishNote: 'Publish Note',
  muralPublishPhoto: 'Publish Photo',
  muralLoading: 'Loading Wall...',
  muralEmptyTitle: 'No posts here yet',
  muralEmptyDesc: 'Try switching to Explore or creating a new post.',
  muralEmptyLangDesc: 'No posts found in the selected content language.',
  muralClearLangFilter: 'Show all languages',
  muralRepostedBy: 'Reposted by',
  muralArticleTag: 'Article',
  muralMinRead: 'min read',
  muralReadFullArticle: 'Read full article',
  muralCommentPlaceholder: 'Write a comment...',
  muralArticleModalTitle: 'Write Article',
  muralArticleTitlePlaceholder: 'Article title',
  muralArticleBodyPlaceholder: 'Write your full article here...',
  muralPublishArticleBtn: 'Publish Article',
  muralBlogLabel: 'Blog / Collection',
  muralArticleLockedTitle: 'Connect an Articles account to publish',
  muralArticleLockedDesc:
    'To write and publish long-form articles with dedicated formatting, connect or create a compatible blog account (WriteFreely).',
  muralArticleLockedBtn: 'Connect or create Articles account',

  postMenuMore: 'More options',
  postMenuCopyLink: 'Copy link',
  postMenuLinkCopied: 'Link copied!',
  postMenuMuteUser: 'Mute user',
  postMenuUserMuted: 'User muted.',
  postMenuEdit: 'Edit post',
  postMenuEditTitle: 'Edit post',
  postMenuUpdated: 'Post updated!',
  postMenuDelete: 'Delete post',
  postMenuDeleteConfirm: 'Do you want to permanently delete this post?',
  postMenuDeleted: 'Post deleted.',

  videosTitle: 'Videos',
  videosPublishTitle: 'Upload Video',
  videosMyChannelTitle: 'My Channel',
  videosShortsTitle: 'Stream',
  videosTabHome: 'Home',
  videosTabSubscriptions: 'Subscriptions',
  videosNavHome: 'Home',
  videosNavPublish: 'Publish',
  videosNavShorts: 'Stream',
  videosNavYou: 'You',
  videosSearchPlaceholder: 'Search videos...',
  videosGo: 'Go',
  videosCategoryPrefix: 'Category',
  videosLanguagePrefix: 'Language',
  videosViewAll: 'Clear filters',
  videosConnectTitle: 'Connect your video account',
  videosConnectDesc: 'Follow favorite channels, upload videos, and sync subscriptions.',
  videosConnectBtn: 'Connect Account',
  videosLoading: 'Loading videos...',
  videosEmptySub: 'No videos in your subscriptions yet',
  videosEmptyGeneral: 'No videos found',
  videosEmptySubDesc: 'Explore Home to discover channels and subscribe.',
  videosEmptyGeneralDesc: 'Try changing the category or language in the top gear menu.',
  videosSubscribe: 'Subscribe',
  videosSubscribed: 'Subscribed',
  videosViews: 'views',
  videosComments: 'Comments',
  videosNoComments: 'No comments on this video yet.',
  videosFilterModalTitle: 'Content Preferences',
  videosPriorityLanguage: 'Language preference',
  videosPriorityLanguageHint: 'Videos in this language and category appear first. Others follow.',
  videosExpandBtn: 'Expand',
  videosFilterInterest: 'Category / Interest',
  videosFilterAll: 'All',
  videosShortsLoading: 'Loading videos...',
  videosShortsEmpty: 'No videos found',
  videosShortsEmptyDesc: 'Try changing the category or priority language in preferences.',
  videosOpenFullPlayer: 'Open details',
  videosUploadConnectTitle: 'Connect your account to upload videos',
  videosUploadConnectDesc: 'Upload videos straight from your device with title, category, tags, and thumbnail.',
  videosUploadFileLabel: 'Video file *',
  videosChooseFile: 'Choose file',
  videosNoFileChosen: 'No file chosen',
  videosUploadTitleLabel: 'Title *',
  videosUploadTitlePlaceholder: 'Your video title',
  videosUploadDescLabel: 'Description',
  videosUploadDescPlaceholder: 'Tell viewers about this video...',
  videosUploadChannelLabel: 'Channel',
  videosUploadCategoryLabel: 'Category',
  videosUploadPrivacyLabel: 'Privacy',
  videosUploadTagsLabel: 'Tags (up to 5, comma-separated)',
  videosUploadThumbLabel: 'Thumbnail (optional)',
  videosUploadSending: 'Uploading video...',
  videosUploadSubmit: 'Publish Video',
  videosUploadDesktopNotice:
    'For advanced upload and editing settings, access Dora Social on Desktop.',
  videosHistoryTitle: 'Watch history',
  videosHistoryEmpty: 'Videos you watch will appear here.',
  videosMyVideosTitle: 'My published videos',
  videosMyVideosEmpty: "You haven't published any videos yet.",
  videosMyVideosUploadFirst: 'Upload first video',
  videosUploadNewShort: '+ Upload new',
  videosAccountNotConnected: 'Video account not connected',

  searchPlaceholder: 'Search posts, photos, videos, @profiles or #tags...',
  searchTabPosts: 'Posts',
  searchTabPhotos: 'Photos',
  searchTabVideos: 'Videos',
  searchTabProfiles: 'Profiles',
  searchTabTags: 'Tags',
  searchSearching: 'Searching...',
  searchNoPosts: 'No posts found for',
  searchNoPhotos: 'No photos found for',
  searchNoVideos: 'No videos found for',
  searchNoProfiles: 'No profiles found for',
  searchNoTags: 'No tags found for',
  searchBackToResults: 'Back to results',
  searchViewPosts: 'View posts',
  searchFollow: 'Follow',
  searchFollowing: 'Following',
  searchWeatherLoading: 'Checking local weather...',
  searchWeatherAllowLocation: 'Enable location for local weather',
  searchWeatherUnavailable: 'Weather unavailable without location',
  searchWeatherClear: 'Clear sky',
  searchWeatherPartlyCloudy: 'Partly cloudy',
  searchWeatherCloudy: 'Cloudy',
  searchWeatherFog: 'Fog',
  searchWeatherRain: 'Rain',
  searchWeatherSnow: 'Snow',
  searchWeatherStorm: 'Thunderstorm',

  profileTitle: 'Profile',
  profileEditBtn: 'Edit Profile',
  profilePostsStat: 'Posts',
  profileFollowingStat: 'Following',
  profileFollowersStat: 'Followers',
  profileConnectionsTitle: 'Connected Accounts',
  profileConnectionsSummary: 'networks connected · Manage or create account',
  profilePrimaryBadge: 'Primary',
  profileNotConnected: 'Not connected',
  profileMyPostsTab: 'My Posts',
  profileSavedTab: 'Saved',
  profileLoadingPosts: 'Loading your posts...',
  profileNoPostsTitle: 'No recent posts',
  profileNoPostsDesc: 'Publish notes, articles, or photos from the Wall in the World tab.',
  profileLoadingSaved: 'Loading saved items...',
  profileNoSavedTitle: 'No saved items yet',
  profileNoSavedDesc: 'Save notes, articles, photos, or videos to revisit anytime.',
  profileSavedVideosHeading: 'Saved videos',
  profileSavedPostsHeading: 'Saved notes, articles & photos',
  profileEditModalTitle: 'Edit Profile',
  profileAvatarLabel: 'Profile photo',
  profileHeaderLabel: 'Cover image',
  profileDisplayNameLabel: 'Display name',
  profileBioLabel: 'Bio',
  profileLinksLabel: 'External links (up to 4)',
  profileLinkNamePlaceholder: 'Label (e.g. Website)',
  profileLinkValuePlaceholder: 'https://...',
  profileSaveChanges: 'Save changes',
  profileSignOutMastodonConfirm: 'Signing out of Mastodon returns to the welcome login screen.',
  profileConfirmSignOut: 'Confirm sign out',
  profileMessageBtn: 'Message',

  settingsTitle: 'Settings',
  settingsAppearance: 'Appearance',
  settingsThemeLight: 'Light',
  settingsThemeDark: 'Dark',
  settingsThemeSystem: 'System',
  settingsFontSize: 'Font Size',
  settingsFontCurrent: 'Current',
  settingsFontReset: 'Default',
  settingsFontSampleText:
    'This is an example of how the text size will appear in your notes, articles, and comments.',
  shortsReadMore: 'Read more',
  shortsHideDesc: 'Hide',
  videosCreatorVideosTitle: 'Published videos',
  videosLikedToast: 'Video liked ✓',
  videosUnlikedToast: 'Like removed',
  settingsConnections: 'Fediverse Connections',
  settingsGuideTermsTitle: 'Dora Social Guide & Terms of Use',
  settingsGuideTermsSubtitle: 'How to use the app, privacy & legal terms',
  settingsAboutTitle: 'About Dora Social',
  settingsAboutSubtitle: 'Version 1.0 · Mission & support',
  settingsSignOutAll: 'Disconnect all accounts',
  settingsSignOutAllConfirm: 'This will sign out all connected accounts on this device.',
  settingsSignOutAllBtn: 'Confirm & sign out',

  settingsAutoTranslateTitle: 'Automatically translate all content',
  settingsAutoTranslateDesc: 'Translates visible posts, forums, search results, and video titles into the app language.',
  settingsShowSensitiveTitle: 'Show sensitive content automatically',
  settingsShowSensitiveDesc: 'When off, sensitive media and content warnings stay blurred until you tap to view.',
  sensitiveContentTapToView: 'Sensitive content • Tap to view',
  sensitiveContentHide: 'Hide',
  openExternally: 'Open in browser',
  readerBlockedHint: 'If this site blocks embedded viewing, open it in your browser.',
  translateAction: 'Translate',
  translatedBadge: 'Translated',
  translatingLabel: 'Translating...',
  viewOriginal: 'View original',
  viewTranslation: 'View translation',
  dontShowAgain: "Don't show again",
  muralShoppingTipText:
    'Tip: Add the hashtag #shoppingdora when sharing books, products, or services so they appear in the Search Shopping tab.',
  muralShoppingTipLink: 'Learn more in the Guide',
  replyingToLabel: 'Replying to',
  searchTabAll: 'All',
  searchTabNews: 'News',
  searchTabImages: 'Images',
  searchTabShopping: 'Shopping',
  searchTrendingLabel: 'Trending on the Fediverse',
  searchResultsFor: 'Results for:',
  searchNoExactPrefix: 'No exact results found for',
  searchRelatedHeading: 'Related Fediverse results',
  searchReadContent: 'Read content',
  searchShoppingBannerText:
    'The Shopping tab combines your search with books, products, and services shared with #shoppingdora across the Fediverse.',
  searchShoppingBannerLink: 'Learn more in the Guide',
  searchShoppingEmptyFor: 'No items found with #shoppingdora for',

  aboutVersion: 'Version 1.0',
  aboutInstitutionalText:
    'The Dora Social app was conceived in Brazil by anthropologist Nino Rhamos with the sole purpose of making access to and integration of Fediverse accounts simple and effortless. It is completely free, ad-free, and has zero data tracking.',
  aboutContactLabel: 'Contact',
  aboutCommunityBtn: 'Suggestions & Support Community',
  aboutCoffeeBtn: 'Buy a coffee and help maintain Dora Social',
};

const ZH_CN: TranslationDict = {
  navChat: 'Messenger',
  navConversation: '对话',
  navContacts: '联系人',
  navMundo: '发现',
  navProfile: '我的',
  back: '返回',
  close: '关闭',
  cancel: '取消',
  confirm: '确认',
  save: '保存',
  saving: '保存中...',
  loading: '加载中...',
  retry: '重试',
  seeMore: '加载更多',
  seeLess: '收起',
  send: '发送',
  share: '分享',
  saved: '已收藏',
  like: '赞',
  repost: '转发',
  comment: '评论',
  open: '打开',
  connect: '连接',
  disconnect: '断开连接',
  switchAccount: '切换账号',
  signOut: '退出',
  allLanguages: '全部语言',
  contentLanguage: '语言偏好',
  interfaceLanguage: '界面语言',
  settings: '设置',

  loginHeadline: '您的统一联邦宇宙客户端',
  loginSubtitlePre: '登录您的',
  loginSubtitlePost: '账号，即可一站式使用私信、联系人、动态墙、视频、搜索与个人主页。',
  loginGuideButton: '什么是联邦宇宙以及如何注册账号',
  loginCardTitle: '使用 Mastodon 登录',
  loginCardHint: '输入您的完整联邦宇宙地址（如 yourname@mastodon.social）或服务器名称。',
  loginComplementaryTitle: '扩展账号连接',
  loginComplementaryDesc: '登录后，您可以在个人主页按需连接 Pixelfed、PeerTube、WriteFreely 与 Lemmy 账号。',
  loginPhotosRole: '照片',
  loginVideosRole: '视频',
  loginArticlesRole: '文章',
  loginForumsRole: '论坛',
  connectIdentifierLabel: '您的完整联邦宇宙地址（或服务器名称）',
  connectIdentifierHint: '例如：yourname@mastodon.social 或 mastodon.social',
  connectTwoStepOAuthHint:
    '第 1 步：输入您的地址或服务器。第 2 步：系统将跳转至您服务器的安全页面，由您输入密码并授权 Dora Social 访问。',
  connectTwoStepPasswordHint:
    '第 1 步：输入您的完整地址或服务器。第 2 步：在下方输入账号密码以安全授权 Dora Social 访问。',
  connectUsernameLabel: '用户名',
  connectUsernameOrEmailLabel: '用户名或邮箱',
  connectPasswordLabel: '账号密码',
  connectBtnLogin: '登录',
  connectBtnConnect: '连接账号',
  connectBtnConnecting: '连接中...',
  connectCreateAccount: '创建账号',
  connectNoAccountTitle: '还没有账号？',
  connectNoAccountDesc: '浏览开放服务器，几分钟即可免费注册。',
  connectTitleMastodon: '连接 Mastodon',
  connectSubMastodon: '主账号，用于私信、联系人、动态墙、搜索与主页',
  connectTitlePixelfed: '连接 Pixelfed',
  connectSubPixelfed: '将照片与图集整合到动态墙并发布图片',
  connectTitlePeerTube: '连接 PeerTube',
  connectSubPeerTube: '观看与发布视频，追踪已订阅频道',
  connectTitleWriteFreely: '连接 WriteFreely',
  connectSubWriteFreely: '撰写并直接发布长篇文章到动态墙',
  connectTitleLemmy: '连接 Lemmy',
  connectSubLemmy: '在论坛社区中投票、评论与发布新主题',

  guideTitle: '什么是联邦宇宙？',
  guideSubtitle: 'Dora Social 快速入门指南',
  guideSignupTitle: '创建账号',
  guideSignupSubtitle: '选择一个开放服务器免费注册',
  guideOpenWebTitle: '开放、无广告的互联网',
  guideOpenWebBody:
    '联邦宇宙是由众多独立服务器互联组成的开放社交网络，就像电子邮件一样。您可以按时间顺序浏览关注的内容，没有算法操控，也没有广告打扰。',
  guideMasterKeyTitle: 'Mastodon 是您的万能钥匙',
  guideMasterKeyBody:
    '您的 Mastodon 账号可解锁整个 Dora Social：私信、联系人、动态墙、论坛、搜索与个人主页。之后，您可随时添加扩展账号连接（视频、照片、文章与论坛实例）。',
  guideStepsTitle: '简单 3 步快速开始',
  guideStep1: '点击“创建账号”并选择一个开放服务器（例如 mastodon.social）。',
  guideStep2: '在打开的安全页面中完成免费注册。',
  guideStep3: '返回 Dora Social，输入您的完整地址（如 yourname@mastodon.social）并点击登录！',
  guideCreateNow: '创建账号',
  guideBackToGuide: '返回指南',
  guideAlreadyCreated: '我已注册账号',
  guideSignupHint: '点击下方任意服务器以在新标签页中打开官方注册页。注册完成后返回此处登录即可。',
  guideSignupDisclaimer:
    '以下选项仅是方便您起步的开放服务器推荐。联邦宇宙拥有成千上万个其他社区——如有需要，您完全可以搜索并选择任何其他实例。',
  guideRegisterBtn: '创建账号',

  chatPrivacyBanner: '通过联邦宇宙发送私信（非端到端加密，请勿发送敏感信息）。',
  chatWelcomeGuidePrompt: '初次使用 Dora Social？点击此处学习全部功能并了解使用条款。',
  chatDontShowAgain: '不再显示此消息',
  chatFeaturedHeading: '精选',
  chatReadMore: '阅读全文',
  chatSearchPlaceholder: '搜索对话...',
  chatNewDm: '新建私信',
  chatLoading: '正在加载对话...',
  chatEmptyTitle: '暂无私信对话',
  chatEmptySearch: '未找到相关对话',
  chatEmptyDesc: '发起私信后，您的对话将显示在这里。',
  chatStartBtn: '发起对话',
  chatViewContactsBtn: '查看联系人',
  chatTypeHandleLabel: '输入完整的 @账号',
  chatPeopleYouFollow: '您关注的人',
  chatNoContactsYet: '尚未加载联系人。',
  chatInputPlaceholder: '输入私信内容...',
  chatSendFirst: '发送第一条私信给',
  chatYouPrefix: '我',
  contactsTitle: '联系人',
  contactsDiscover: '发现',
  contactsSubtitle: '您关注的人',
  contactsCountSuffix: '个账号',
  contactsSearchPlaceholder: '按名称或 @账号搜索',
  contactsLoading: '正在加载关注列表...',
  contactsEmptyTitle: '您尚未关注任何账号',
  contactsEmptyDesc: '使用搜索功能查找并关注新朋友。',
  contactsSearchAction: '探索主页',
  contactsLoadMore: '加载更多联系人',
  contactsOpenProfile: '查看主页',
  contactsDirectMessage: '发送私信',

  mundoTitle: '发现',
  mundoSubtitle: '动态墙、视频、论坛与搜索',
  mundoMuralTitle: '动态墙',
  mundoMuralDesc: '按时间顺序浏览笔记、文章与照片',
  mundoVideosTitle: '视频',
  mundoVideosDesc: '观看视频、刷竖屏短视频与关注频道',
  mundoForumsTitle: '论坛',
  mundoForumsDesc: '主题社区、开放讨论与嵌套评论',
  mundoSearchTitle: '搜索',
  mundoSearchDesc: '查找动态、照片、视频、主页与标签',
  mundoSearchPlaceholder: '搜索动态、照片、视频、@账号或 #标签...',
  searchAction: '搜索',

  forumsTitle: '论坛',
  forumsTabHot: '热门',
  forumsTabNew: '最新',
  forumsOfficialTitle: 'Dora Social 空间',
  forumsOfficialSubtitle: '建议、问答与最新动态',
  forumsOfficialEmptyTitle: '官方社区已准备就绪',
  forumsOfficialEmptyDesc:
    '这里是专为 Dora Social 建议、疑问和更新设立的社区空间。连接您的论坛账号即可发起首个主题，或在发布后参与讨论。',
  forumsNewTopicBtn: '新主题',
  forumsConnectRequiredTitle: '连接论坛账号即可参与互动',
  forumsConnectRequiredDesc:
    '论坛阅读对所有人开放。如需投票、评论或发布新主题，请先连接或创建一个论坛账号。',
  forumsConnectRequiredBtn: '连接或创建论坛账号',
  forumsLoading: '正在加载讨论...',
  forumsEmpty: '暂无主题',
  forumsEmptyDesc: '试试切换标签或在右上角设置中更改语言筛选。',
  forumsCommentsTitle: '评论',
  forumsNoComments: '该主题暂无评论，来发表第一条观点吧！',
  forumsReplyBtn: '回复',
  forumsWriteCommentPlaceholder: '写下评论...',
  forumsReplyPlaceholder: '写下您的回复...',
  forumsNewTopicTitle: '发布新主题',
  forumsCommunityLabel: '社区',
  forumsCommunitySearchPlaceholder: '搜索社区...',
  forumsTopicTitleLabel: '主题标题 *',
  forumsTopicTitlePlaceholder: '您想讨论什么话题？',
  forumsTopicUrlLabel: '链接（可选）',
  forumsTopicBodyLabel: '讨论内容',
  forumsTopicBodyPlaceholder: '写下您的想法、问题或建议...',
  forumsPublishTopicBtn: '发布主题',
  forumsFilterTitle: '论坛选项',
  forumsLoadMore: '加载更多主题',
  forumsOpenLink: '打开外部链接',
  forumsCommentSent: '评论已发布！',
  forumsTopicPublished: '主题已发布！',
  forumsAccountConnected: '论坛账号已连接',
  forumsAccountNotConnected: '开放阅读 · 连接账号即可投票和评论',

  muralTitle: '动态墙',
  muralScopeFollowing: '关注',
  muralScopeGeneral: '探索',
  muralOptionsTitle: '动态墙选项',
  muralConnectionsTitle: '扩展账号',
  muralAllConnected: '所有扩展账号均已连接。',
  muralComposerPlaceholder: '分享一条笔记或照片配文...',
  muralPhotoBtn: '照片',
  muralWriteArticleBtn: '文章',
  muralPublishNote: '发布笔记',
  muralPublishPhoto: '发布照片',
  muralLoading: '正在加载动态墙...',
  muralEmptyTitle: '这里暂时没有动态',
  muralEmptyDesc: '试试切换到“广场”，或在上方发布第一条笔记。',
  muralEmptyLangDesc: '所选内容语言下暂无动态。',
  muralClearLangFilter: '显示全部语言',
  muralRepostedBy: '转发自',
  muralArticleTag: '文章',
  muralMinRead: '分钟阅读',
  muralReadFullArticle: '阅读全文',
  muralCommentPlaceholder: '写下评论...',
  muralArticleModalTitle: '撰写文章',
  muralArticleTitlePlaceholder: '文章标题',
  muralArticleBodyPlaceholder: '在此撰写完整文章内容...',
  muralPublishArticleBtn: '发布文章',
  muralBlogLabel: '博客 / 专栏',
  muralArticleLockedTitle: '连接文章账号即可发布',
  muralArticleLockedDesc: '如需撰写并发布无字数限制的专排长篇文章，请先连接或创建一个兼容的博客账号（WriteFreely）。',
  muralArticleLockedBtn: '连接或创建文章账号',

  postMenuMore: '更多选项',
  postMenuCopyLink: '复制链接',
  postMenuLinkCopied: '链接已复制！',
  postMenuMuteUser: '屏蔽用户',
  postMenuUserMuted: '已屏蔽该用户。',
  postMenuEdit: '编辑动态',
  postMenuEditTitle: '编辑动态',
  postMenuUpdated: '动态已更新！',
  postMenuDelete: '删除动态',
  postMenuDeleteConfirm: '确定要永久删除这条动态吗？',
  postMenuDeleted: '动态已删除。',

  videosTitle: '视频',
  videosPublishTitle: '发布视频',
  videosMyChannelTitle: '我的频道',
  videosShortsTitle: '视频流',
  videosTabHome: '首页',
  videosTabSubscriptions: '订阅',
  videosNavHome: '首页',
  videosNavPublish: '发布',
  videosNavShorts: '视频流',
  videosNavYou: '我的',
  videosSearchPlaceholder: '搜索视频...',
  videosGo: '搜索',
  videosCategoryPrefix: '分类',
  videosLanguagePrefix: '语言',
  videosViewAll: '清除筛选',
  videosConnectTitle: '连接您的视频账号',
  videosConnectDesc: '关注喜爱频道、发布新视频并同步订阅列表。',
  videosConnectBtn: '连接账号',
  videosLoading: '正在加载视频...',
  videosEmptySub: '您的订阅中暂无视频',
  videosEmptyGeneral: '未找到视频',
  videosEmptySubDesc: '前往“首页”探索频道并订阅。',
  videosEmptyGeneralDesc: '试试在右上角设置中更改分类或语言筛选。',
  videosSubscribe: '订阅',
  videosSubscribed: '已订阅',
  videosViews: '次观看',
  videosComments: '评论',
  videosNoComments: '该视频暂无评论。',
  videosFilterModalTitle: '内容偏好',
  videosPriorityLanguage: '语言偏好',
  videosPriorityLanguageHint: '该语言和分类的视频优先显示，其他视频随后显示。',
  videosExpandBtn: '全屏展开',
  videosFilterInterest: '分类 / 兴趣',
  videosFilterAll: '全部',
  videosShortsLoading: '正在加载视频...',
  videosShortsEmpty: '未找到视频',
  videosShortsEmptyDesc: '请尝试在偏好设置中更改分类或优先语言。',
  videosOpenFullPlayer: '查看详情',
  videosUploadConnectTitle: '连接账号后即可发布视频',
  videosUploadConnectDesc: '直接从设备上传视频，自定义标题、分类、标签与封面。',
  videosUploadFileLabel: '视频文件 *',
  videosChooseFile: '选择文件',
  videosNoFileChosen: '未选择文件',
  videosUploadTitleLabel: '标题 *',
  videosUploadTitlePlaceholder: '输入视频标题',
  videosUploadDescLabel: '简介',
  videosUploadDescPlaceholder: '介绍一下这个视频...',
  videosUploadChannelLabel: '频道',
  videosUploadCategoryLabel: '分类',
  videosUploadPrivacyLabel: '隐私',
  videosUploadTagsLabel: '标签（最多 5 个，用逗号分隔）',
  videosUploadThumbLabel: '封面图（可选）',
  videosUploadSending: '正在上传视频...',
  videosUploadSubmit: '发布视频',
  videosUploadDesktopNotice: '如需高级上传与编辑设置，请使用桌面版 Dora Social。',
  videosHistoryTitle: '观看历史',
  videosHistoryEmpty: '您观看过的视频将显示在这里。',
  videosMyVideosTitle: '我发布的视频',
  videosMyVideosEmpty: '您尚未发布任何视频。',
  videosMyVideosUploadFirst: '发布首个视频',
  videosUploadNewShort: '+ 上传新视频',
  videosAccountNotConnected: '未连接视频账号',

  searchPlaceholder: '搜索动态、照片、视频、@账号或 #标签...',
  searchTabPosts: '动态',
  searchTabPhotos: '照片',
  searchTabVideos: '视频',
  searchTabProfiles: '主页',
  searchTabTags: '标签',
  searchSearching: '搜索中...',
  searchNoPosts: '未找到相关动态：',
  searchNoPhotos: '未找到相关照片：',
  searchNoVideos: '未找到相关视频：',
  searchNoProfiles: '未找到相关主页：',
  searchNoTags: '未找到相关标签：',
  searchBackToResults: '返回搜索结果',
  searchViewPosts: '查看动态',
  searchFollow: '关注',
  searchFollowing: '已关注',
  searchWeatherLoading: '正在获取本地天气...',
  searchWeatherAllowLocation: '开启定位以查看当地天气',
  searchWeatherUnavailable: '未授权定位，暂无法显示天气',
  searchWeatherClear: '晴朗',
  searchWeatherPartlyCloudy: '多云间晴',
  searchWeatherCloudy: '阴天',
  searchWeatherFog: '有雾',
  searchWeatherRain: '降雨',
  searchWeatherSnow: '降雪',
  searchWeatherStorm: '雷暴',

  profileTitle: '我的',
  profileEditBtn: '编辑资料',
  profilePostsStat: '动态',
  profileFollowingStat: '关注',
  profileFollowersStat: '粉丝',
  profileConnectionsTitle: '已连接账号',
  profileConnectionsSummary: '个网络已连接 · 管理或创建账号',
  profilePrimaryBadge: '主账号',
  profileNotConnected: '未连接',
  profileMyPostsTab: '我的动态',
  profileSavedTab: '收藏',
  profileLoadingPosts: '正在加载您的动态...',
  profileNoPostsTitle: '暂无近期动态',
  profileNoPostsDesc: '前往“发现”中的动态墙发布笔记、文章或照片。',
  profileLoadingSaved: '正在加载收藏内容...',
  profileNoSavedTitle: '暂无收藏内容',
  profileNoSavedDesc: '收藏笔记、文章、照片或视频，随时回顾。',
  profileSavedVideosHeading: '收藏的视频',
  profileSavedPostsHeading: '收藏的笔记、文章与照片',
  profileEditModalTitle: '编辑资料',
  profileAvatarLabel: '头像',
  profileHeaderLabel: '封面图片',
  profileDisplayNameLabel: '显示名称',
  profileBioLabel: '个人简介',
  profileLinksLabel: '外部链接（最多 4 个）',
  profileLinkNamePlaceholder: '名称（如：网站）',
  profileLinkValuePlaceholder: 'https://...',
  profileSaveChanges: '保存更改',
  profileSignOutMastodonConfirm: '退出 Mastodon 后将返回登录欢迎页。',
  profileConfirmSignOut: '确认退出',
  profileMessageBtn: '私信',

  settingsTitle: '设置',
  settingsAppearance: '外观',
  settingsThemeLight: '浅色',
  settingsThemeDark: '深色',
  settingsThemeSystem: '跟随系统',
  settingsFontSize: '字体大小',
  settingsFontCurrent: '当前',
  settingsFontReset: '默认',
  settingsFontSampleText:
    '这是一个示例，展示文字大小在您的动态、文章和评论中的显示效果。',
  shortsReadMore: '展开',
  shortsHideDesc: '收起',
  videosCreatorVideosTitle: '已发布的视频',
  videosLikedToast: '已点赞视频 ✓',
  videosUnlikedToast: '已取消点赞',
  settingsConnections: '联邦宇宙连接',
  settingsGuideTermsTitle: 'Dora Social 使用指南与条款',
  settingsGuideTermsSubtitle: '使用说明、隐私透明与法律责任',
  settingsAboutTitle: '关于 Dora Social',
  settingsAboutSubtitle: '1.0 版本 · 项目介绍与支持',
  settingsSignOutAll: '断开所有账号连接',
  settingsSignOutAllConfirm: '这将退出此设备上所有已连接的账号。',
  settingsSignOutAllBtn: '确认退出',

  settingsAutoTranslateTitle: '自动翻译全部内容',
  settingsAutoTranslateDesc: '将屏幕中可见的动态、论坛、搜索结果和视频标题自动翻译为应用语言。',
  settingsShowSensitiveTitle: '自动显示敏感内容',
  settingsShowSensitiveDesc: '关闭时，敏感媒体和内容警告将保持模糊，点击后才会显示。',
  sensitiveContentTapToView: '敏感内容 • 点击查看',
  sensitiveContentHide: '隐藏',
  openExternally: '在浏览器中打开',
  readerBlockedHint: '如果该网站禁止内嵌浏览，可在外部浏览器中打开。',
  translateAction: '翻译',
  translatedBadge: '已翻译',
  translatingLabel: '翻译中...',
  viewOriginal: '查看原文',
  viewTranslation: '查看译文',
  dontShowAgain: '不再显示',
  muralShoppingTipText:
    '提示：发布书籍、商品或服务时添加 #shoppingdora 标签，即可展示在搜索的“购物”分类中。',
  muralShoppingTipLink: '在使用指南中了解更多',
  replyingToLabel: '回复',
  searchTabAll: '全部',
  searchTabNews: '新闻',
  searchTabImages: '图片',
  searchTabShopping: '购物',
  searchTrendingLabel: '联邦宇宙热门',
  searchResultsFor: '搜索结果：',
  searchNoExactPrefix: '未找到完全匹配的结果：',
  searchRelatedHeading: '联邦宇宙相关内容',
  searchReadContent: '阅读内容',
  searchShoppingBannerText:
    '“购物”标签页会将您的搜索词与联邦宇宙中带有 #shoppingdora 的书籍、商品和服务帖子进行匹配。',
  searchShoppingBannerLink: '在使用指南中了解更多',
  searchShoppingEmptyFor: '未找到带有 #shoppingdora 的项目：',

  aboutVersion: '1.0 版本',
  aboutInstitutionalText:
    'Dora Social 应用由巴西人类学家 Nino Rhamos 构想并发起，唯一宗旨是让联邦宇宙账号的访问与整合更加简单便捷。本应用完全免费、无广告且零数据追踪。',
  aboutContactLabel: '联系邮箱',
  aboutCommunityBtn: '建议与支持社区',
  aboutCoffeeBtn: '请喝一杯咖啡，支持 Dora Social 持续维护',
};

const ES: TranslationDict = {
  navChat: 'Messenger',
  navConversation: 'Conversación',
  navContacts: 'Contactos',
  navMundo: 'Mundo',
  navProfile: 'Perfil',
  back: 'Volver',
  close: 'Cerrar',
  cancel: 'Cancelar',
  confirm: 'Confirmar',
  save: 'Guardar',
  saving: 'Guardando...',
  loading: 'Cargando...',
  retry: 'Intentar de nuevo',
  seeMore: 'Ver más',
  seeLess: 'Ver menos',
  send: 'Enviar',
  share: 'Compartir',
  saved: 'Guardado',
  like: 'Me gusta',
  repost: 'Compartir',
  comment: 'Comentar',
  open: 'Abrir',
  connect: 'Conectar',
  disconnect: 'Desconectar',
  switchAccount: 'Cambiar cuenta',
  signOut: 'Salir',
  allLanguages: 'Todos los idiomas',
  contentLanguage: 'Preferencia de idioma',
  interfaceLanguage: 'Idioma de la interfaz',
  settings: 'Configuración',

  loginHeadline: 'Tu cliente unificado del Fediverso',
  loginSubtitlePre: 'Conecta tu cuenta de',
  loginSubtitlePost: 'para acceder a Chat, Contactos, Muro, Videos, Búsqueda y Perfil en un solo lugar.',
  loginGuideButton: 'Qué es el Fediverso y cómo crear una cuenta',
  loginCardTitle: 'Iniciar sesión con Mastodon',
  loginCardHint:
    'Ingresa tu dirección completa del Fediverso (ej.: tunombre@mastodon.social) o solo el nombre del servidor.',
  loginComplementaryTitle: 'Conexiones complementarias',
  loginComplementaryDesc:
    'Después de entrar, puedes conectar opcionalmente en tu Perfil tus cuentas de Pixelfed, PeerTube, WriteFreely y Lemmy.',
  loginPhotosRole: 'Fotos',
  loginVideosRole: 'Videos',
  loginArticlesRole: 'Artículos',
  loginForumsRole: 'Foros',
  connectIdentifierLabel: 'Tu dirección completa del Fediverso (o nombre del servidor)',
  connectIdentifierHint: 'Ej.: tunombre@mastodon.social o mastodon.social',
  connectTwoStepOAuthHint:
    'Paso 1: Ingresa tu dirección o servidor. Paso 2: Serás llevado a la pantalla segura de tu servidor para ingresar tu contraseña y autorizar el acceso a Dora Social.',
  connectTwoStepPasswordHint:
    'Paso 1: Ingresa tu dirección completa o servidor. Paso 2: Escribe tu contraseña abajo para autorizar el acceso seguro a Dora Social.',
  connectUsernameLabel: 'Usuario',
  connectUsernameOrEmailLabel: 'Usuario o correo electrónico',
  connectPasswordLabel: 'Contraseña de la cuenta',
  connectBtnLogin: 'Entrar',
  connectBtnConnect: 'Conectar Cuenta',
  connectBtnConnecting: 'Conectando...',
  connectCreateAccount: 'Crear Cuenta',
  connectNoAccountTitle: '¿Aún no tienes una cuenta?',
  connectNoAccountDesc: 'Explora servidores abiertos y crea tu cuenta gratis en pocos minutos.',
  connectTitleMastodon: 'Conectar Mastodon',
  connectSubMastodon: 'Cuenta principal para Chat, Contactos, Muro, Búsqueda y Perfil',
  connectTitlePixelfed: 'Conectar Pixelfed',
  connectSubPixelfed: 'Integra tus fotos y galerías al Muro y publica imágenes',
  connectTitlePeerTube: 'Conectar PeerTube',
  connectSubPeerTube: 'Mira, publica videos y sigue tus canales suscritos',
  connectTitleWriteFreely: 'Conectar WriteFreely',
  connectSubWriteFreely: 'Escribe y publica artículos largos directamente en el Muro',
  connectTitleLemmy: 'Conectar Lemmy',
  connectSubLemmy: 'Vota, comenta y crea nuevos temas en las comunidades de Foros',

  guideTitle: '¿Qué es el Fediverso?',
  guideSubtitle: 'Guía rápida para empezar en Dora Social',
  guideSignupTitle: 'Crear Cuenta',
  guideSignupSubtitle: 'Elige un servidor abierto para registrarte gratis',
  guideOpenWebTitle: 'Una internet abierta, sin anuncios',
  guideOpenWebBody:
    'El Fediverso es una red social abierta formada por servidores independientes que se comunican entre sí — igual que el correo electrónico. Sigues a personas y contenidos en orden cronológico, sin algoritmos manipulando tu feed y sin publicidad.',
  guideMasterKeyTitle: 'Mastodon como tu llave maestra',
  guideMasterKeyBody:
    'Tu cuenta de Mastodon desbloquea todo Dora Social: Chat, Contactos, Muro, Foros, Búsqueda y Perfil. Luego, cuando quieras, puedes añadir tus Conexiones Complementarias (instancias de Videos, Fotos, Artículos y Foros).',
  guideStepsTitle: 'Cómo entrar en 3 pasos sencillos',
  guideStep1: 'Toca en Crear Cuenta y elige un servidor abierto (ej.: mastodon.social).',
  guideStep2: 'Completa tu registro gratuito en la pestaña que se abrirá.',
  guideStep3: 'Vuelve a Dora Social, escribe tu dirección (ej.: tunombre@mastodon.social) y toca en Entrar.',
  guideCreateNow: 'Crear Cuenta',
  guideBackToGuide: 'Volver a la guía',
  guideAlreadyCreated: 'Ya creé mi cuenta',
  guideSignupHint:
    'Toca cualquier servidor abajo para abrir la página oficial de registro en una pestaña segura. Cuando termines de crear tu cuenta, vuelve aquí para entrar.',
  guideSignupDisclaimer:
    'Las opciones de abajo son solo sugerencias de servidores abiertos para empezar. El Fediverso cuenta con miles de otras comunidades: puedes buscar y elegir cualquier otra instancia si lo prefieres.',
  guideRegisterBtn: 'Crear Cuenta',

  chatPrivacyBanner:
    'Mensajes privados vía Fediverso (sin cifrado de extremo a extremo — evita datos sensibles).',
  chatWelcomeGuidePrompt:
    '¿Nuevo en Dora Social? Aprende a usar todas las funciones y conoce los términos tocando aquí.',
  chatDontShowAgain: 'No mostrar este mensaje de nuevo',
  chatFeaturedHeading: 'Destacado',
  chatReadMore: 'Leer más',
  chatSearchPlaceholder: 'Buscar conversaciones...',
  chatNewDm: 'Nuevo mensaje directo',
  chatLoading: 'Cargando conversaciones...',
  chatEmptyTitle: 'Aún no hay mensajes directos',
  chatEmptySearch: 'No se encontró ninguna conversación',
  chatEmptyDesc: 'Tus conversaciones privadas aparecerán aquí en cuanto inicies un chat.',
  chatStartBtn: 'Iniciar conversación',
  chatViewContactsBtn: 'Ver Contactos',
  chatTypeHandleLabel: 'Escribe el @usuario completo',
  chatPeopleYouFollow: 'Personas que sigues',
  chatNoContactsYet: 'Aún no se cargaron contactos.',
  chatInputPlaceholder: 'Escribe un mensaje directo...',
  chatSendFirst: 'Envía el primer mensaje directo a',
  chatYouPrefix: 'Tú',
  contactsTitle: 'Contactos',
  contactsDiscover: 'Descubrir',
  contactsSubtitle: 'Personas que sigues',
  contactsCountSuffix: 'cuentas',
  contactsSearchPlaceholder: 'Buscar por nombre o @usuario',
  contactsLoading: 'Cargando cuentas que sigues...',
  contactsEmptyTitle: 'Aún no sigues ninguna cuenta',
  contactsEmptyDesc: 'Usa la Búsqueda para encontrar y seguir nuevos perfiles.',
  contactsSearchAction: 'Explorar perfiles',
  contactsLoadMore: 'Cargar más contactos',
  contactsOpenProfile: 'Abrir perfil',
  contactsDirectMessage: 'Mensaje directo',

  mundoTitle: 'Mundo',
  mundoSubtitle: 'Muro, videos, foros y descubrimiento',
  mundoMuralTitle: 'Muro',
  mundoMuralDesc: 'Notas, artículos y fotos en orden cronológico',
  mundoVideosTitle: 'Videos',
  mundoVideosDesc: 'Mira, explora videos cortos y sigue tus canales',
  mundoForumsTitle: 'Foros',
  mundoForumsDesc: 'Debates temáticos, comunidades y conversaciones abiertas',
  mundoSearchTitle: 'Búsqueda',
  mundoSearchDesc: 'Encuentra publicaciones, fotos, videos, perfiles y etiquetas',
  mundoSearchPlaceholder: 'Buscar publicaciones, fotos, videos, @perfiles o #tags...',
  searchAction: 'Buscar',

  forumsTitle: 'Foros',
  forumsTabHot: 'Destacados',
  forumsTabNew: 'Recientes',
  forumsOfficialTitle: 'Espacio Dora Social',
  forumsOfficialSubtitle: 'Sugerencias, Dudas y Novedades',
  forumsOfficialEmptyTitle: 'Comunidad oficial lista para empezar',
  forumsOfficialEmptyDesc:
    'Este es el espacio dedicado a sugerencias, dudas y novedades de Dora Social. Conecta tu cuenta de Foros para iniciar el primer tema o seguir las discusiones en cuanto se publiquen.',
  forumsNewTopicBtn: 'Nuevo Tema',
  forumsConnectRequiredTitle: 'Conecta tu cuenta de Foros para participar',
  forumsConnectRequiredDesc:
    'La lectura de los foros está abierta para todos. Para votar, comentar o abrir nuevos temas, conecta o crea una cuenta de Foros.',
  forumsConnectRequiredBtn: 'Conectar o crear cuenta de Foros',
  forumsLoading: 'Cargando discusiones...',
  forumsEmpty: 'No se encontró ningún tema',
  forumsEmptyDesc: 'Prueba cambiar de pestaña o el idioma en el icono de configuración superior.',
  forumsCommentsTitle: 'Comentarios',
  forumsNoComments: 'Aún no hay comentarios en este tema. ¡Sé el primero en participar!',
  forumsReplyBtn: 'Responder',
  forumsWriteCommentPlaceholder: 'Escribe un comentario...',
  forumsReplyPlaceholder: 'Escribe tu respuesta...',
  forumsNewTopicTitle: 'Nuevo Tema',
  forumsCommunityLabel: 'Comunidad',
  forumsCommunitySearchPlaceholder: 'Buscar comunidad...',
  forumsTopicTitleLabel: 'Título del tema *',
  forumsTopicTitlePlaceholder: '¿De qué te gustaría hablar?',
  forumsTopicUrlLabel: 'Enlace (opcional)',
  forumsTopicBodyLabel: 'Texto de la discusión',
  forumsTopicBodyPlaceholder: 'Escribe tu mensaje, duda o sugerencia...',
  forumsPublishTopicBtn: 'Publicar Tema',
  forumsFilterTitle: 'Opciones de Foros',
  forumsLoadMore: 'Cargar más temas',
  forumsOpenLink: 'Abrir enlace externo',
  forumsCommentSent: '¡Comentario publicado!',
  forumsTopicPublished: '¡Tema publicado!',
  forumsAccountConnected: 'Cuenta de Foros conectada',
  forumsAccountNotConnected: 'Lectura abierta · Conecta una cuenta para votar y comentar',

  muralTitle: 'Muro',
  muralScopeFollowing: 'Siguiendo',
  muralScopeGeneral: 'Explorar',
  muralOptionsTitle: 'Opciones del Muro',
  muralConnectionsTitle: 'Conexiones complementarias',
  muralAllConnected: 'Todas las cuentas complementarias ya están conectadas.',
  muralComposerPlaceholder: 'Comparte una nota o descripción para tu foto...',
  muralPhotoBtn: 'Foto',
  muralWriteArticleBtn: 'Artículo',
  muralPublishNote: 'Publicar Nota',
  muralPublishPhoto: 'Publicar Foto',
  muralLoading: 'Cargando Muro...',
  muralEmptyTitle: 'Aún no hay publicaciones por aquí',
  muralEmptyDesc: 'Prueba cambiar a Explorar o crear una nueva publicación.',
  muralEmptyLangDesc: 'No se encontraron publicaciones en el idioma seleccionado.',
  muralClearLangFilter: 'Mostrar todos los idiomas',
  muralRepostedBy: 'Compartido por',
  muralArticleTag: 'Artículo',
  muralMinRead: 'min de lectura',
  muralReadFullArticle: 'Leer artículo completo',
  muralCommentPlaceholder: 'Escribe un comentario...',
  muralArticleModalTitle: 'Escribir Artículo',
  muralArticleTitlePlaceholder: 'Título del artículo',
  muralArticleBodyPlaceholder: 'Escribe tu artículo completo aquí...',
  muralPublishArticleBtn: 'Publicar Artículo',
  muralBlogLabel: 'Blog / Colección',
  muralArticleLockedTitle: 'Conecta una cuenta de Artículos para publicar',
  muralArticleLockedDesc:
    'Para escribir y publicar artículos largos con formato dedicado, conecta o crea una cuenta de blog compatible (WriteFreely).',
  muralArticleLockedBtn: 'Conectar o crear cuenta de Artículos',

  postMenuMore: 'Más opciones',
  postMenuCopyLink: 'Copiar enlace',
  postMenuLinkCopied: '¡Enlace copiado!',
  postMenuMuteUser: 'Silenciar usuario',
  postMenuUserMuted: 'Usuario silenciado.',
  postMenuEdit: 'Editar publicación',
  postMenuEditTitle: 'Editar publicación',
  postMenuUpdated: '¡Publicación actualizada!',
  postMenuDelete: 'Eliminar publicación',
  postMenuDeleteConfirm: '¿Deseas eliminar esta publicación de forma permanente?',
  postMenuDeleted: 'Publicación eliminada.',

  videosTitle: 'Videos',
  videosPublishTitle: 'Publicar Video',
  videosMyChannelTitle: 'Mi Canal',
  videosShortsTitle: 'Flujo',
  videosTabHome: 'Inicio',
  videosTabSubscriptions: 'Suscripciones',
  videosNavHome: 'Inicio',
  videosNavPublish: 'Publicar',
  videosNavShorts: 'Flujo',
  videosNavYou: 'Tú',
  videosSearchPlaceholder: 'Buscar videos...',
  videosGo: 'Ir',
  videosCategoryPrefix: 'Categoría',
  videosLanguagePrefix: 'Idioma',
  videosViewAll: 'Limpiar filtros',
  videosConnectTitle: 'Conecta tu cuenta de videos',
  videosConnectDesc: 'Sigue tus canales favoritos, publica nuevos videos y sincroniza tus suscripciones.',
  videosConnectBtn: 'Conectar Cuenta',
  videosLoading: 'Cargando videos...',
  videosEmptySub: 'Aún no hay videos en tus suscripciones',
  videosEmptyGeneral: 'No se encontró ningún video',
  videosEmptySubDesc: 'Explora la pestaña Inicio para descubrir canales y suscribirte.',
  videosEmptyGeneralDesc: 'Prueba cambiar la categoría o el idioma en el icono de configuración superior.',
  videosSubscribe: 'Suscribirse',
  videosSubscribed: 'Suscrito',
  videosViews: 'visualizaciones',
  videosComments: 'Comentarios',
  videosNoComments: 'Aún no hay comentarios en este video.',
  videosFilterModalTitle: 'Preferencias de Contenido',
  videosPriorityLanguage: 'Preferencia de idioma',
  videosPriorityLanguageHint: 'Los videos en este idioma y categoría aparecen primero. Otros vienen después.',
  videosExpandBtn: 'Expandir',
  videosFilterInterest: 'Categoría / Interés',
  videosFilterAll: 'Todos',
  videosShortsLoading: 'Cargando videos...',
  videosShortsEmpty: 'No se encontraron videos',
  videosShortsEmptyDesc: 'Prueba cambiar la categoría o el idioma prioritario en preferencias.',
  videosOpenFullPlayer: 'Abrir detalles',
  videosUploadConnectTitle: 'Conecta tu cuenta para publicar videos',
  videosUploadConnectDesc: 'Sube videos directamente desde tu dispositivo con título, categoría, etiquetas y miniatura.',
  videosUploadFileLabel: 'Archivo de video *',
  videosChooseFile: 'Elegir archivo',
  videosNoFileChosen: 'Ningún archivo seleccionado',
  videosUploadTitleLabel: 'Título *',
  videosUploadTitlePlaceholder: 'Título de tu video',
  videosUploadDescLabel: 'Descripción',
  videosUploadDescPlaceholder: 'Cuenta sobre el video...',
  videosUploadChannelLabel: 'Canal',
  videosUploadCategoryLabel: 'Categoría',
  videosUploadPrivacyLabel: 'Privacidad',
  videosUploadTagsLabel: 'Etiquetas (hasta 5, separadas por coma)',
  videosUploadThumbLabel: 'Miniatura (opcional)',
  videosUploadSending: 'Subiendo video...',
  videosUploadSubmit: 'Publicar Video',
  videosUploadDesktopNotice:
    'Para opciones avanzadas de carga y edición, accede a Dora Social en la versión de Escritorio.',
  videosHistoryTitle: 'Historial de reproducción',
  videosHistoryEmpty: 'Los videos que veas aparecerán aquí.',
  videosMyVideosTitle: 'Mis videos publicados',
  videosMyVideosEmpty: 'Aún no has publicado ningún video.',
  videosMyVideosUploadFirst: 'Publicar primer video',
  videosUploadNewShort: '+ Subir nuevo',
  videosAccountNotConnected: 'Cuenta de videos no conectada',

  searchPlaceholder: 'Buscar publicaciones, fotos, videos, @perfiles o #tags...',
  searchTabPosts: 'Posts',
  searchTabPhotos: 'Fotos',
  searchTabVideos: 'Videos',
  searchTabProfiles: 'Perfiles',
  searchTabTags: 'Tags',
  searchSearching: 'Buscando...',
  searchNoPosts: 'No se encontraron publicaciones para',
  searchNoPhotos: 'No se encontraron fotos para',
  searchNoVideos: 'No se encontraron videos para',
  searchNoProfiles: 'No se encontraron perfiles para',
  searchNoTags: 'No se encontraron etiquetas para',
  searchBackToResults: 'Volver a los resultados',
  searchViewPosts: 'Ver publicaciones',
  searchFollow: 'Seguir',
  searchFollowing: 'Siguiendo',
  searchWeatherLoading: 'Obteniendo el clima local...',
  searchWeatherAllowLocation: 'Activar ubicación para ver el clima',
  searchWeatherUnavailable: 'Clima no disponible sin ubicación',
  searchWeatherClear: 'Cielo despejado',
  searchWeatherPartlyCloudy: 'Parcialmente nublado',
  searchWeatherCloudy: 'Nublado',
  searchWeatherFog: 'Niebla',
  searchWeatherRain: 'Lluvia',
  searchWeatherSnow: 'Nieve',
  searchWeatherStorm: 'Tormenta',

  profileTitle: 'Perfil',
  profileEditBtn: 'Editar Perfil',
  profilePostsStat: 'Publicaciones',
  profileFollowingStat: 'Siguiendo',
  profileFollowersStat: 'Seguidores',
  profileConnectionsTitle: 'Cuentas Conectadas',
  profileConnectionsSummary: 'redes conectadas · Gestionar o crear cuenta',
  profilePrimaryBadge: 'Principal',
  profileNotConnected: 'No conectado',
  profileMyPostsTab: 'Mis Publicaciones',
  profileSavedTab: 'Guardados',
  profileLoadingPosts: 'Cargando tus publicaciones...',
  profileNoPostsTitle: 'Sin publicaciones recientes',
  profileNoPostsDesc: 'Publica notas, artículos o fotos desde el Muro en la pestaña Mundo.',
  profileLoadingSaved: 'Cargando elementos guardados...',
  profileNoSavedTitle: 'Aún no tienes elementos guardados',
  profileNoSavedDesc: 'Guarda notas, artículos, fotos o videos para releer y ver cuando quieras.',
  profileSavedVideosHeading: 'Videos guardados',
  profileSavedPostsHeading: 'Notas, artículos y fotos guardadas',
  profileEditModalTitle: 'Editar Perfil',
  profileAvatarLabel: 'Foto de perfil',
  profileHeaderLabel: 'Imagen de portada',
  profileDisplayNameLabel: 'Nombre visible',
  profileBioLabel: 'Biografía',
  profileLinksLabel: 'Enlaces externos (hasta 4)',
  profileLinkNamePlaceholder: 'Etiqueta (ej.: Sitio web)',
  profileLinkValuePlaceholder: 'https://...',
  profileSaveChanges: 'Guardar cambios',
  profileSignOutMastodonConfirm: 'Al salir de Mastodon volverás a la pantalla inicial de inicio de sesión.',
  profileConfirmSignOut: 'Confirmar salida',
  profileMessageBtn: 'Mensaje',

  settingsTitle: 'Configuración',
  settingsAppearance: 'Apariencia',
  settingsThemeLight: 'Claro',
  settingsThemeDark: 'Oscuro',
  settingsThemeSystem: 'Sistema',
  settingsFontSize: 'Tamaño de Fuente',
  settingsFontCurrent: 'Actual',
  settingsFontReset: 'Predeterminado',
  settingsFontSampleText:
    'Este es un ejemplo de cómo se verá el tamaño del texto en tus notas, artículos y comentarios.',
  shortsReadMore: 'Leer más',
  shortsHideDesc: 'Ocultar',
  videosCreatorVideosTitle: 'Videos publicados',
  videosLikedToast: 'Video marcado con me gusta ✓',
  videosUnlikedToast: 'Me gusta eliminado',
  settingsConnections: 'Conexiones del Fediverso',
  settingsGuideTermsTitle: 'Guía de Dora Social y Términos de Uso',
  settingsGuideTermsSubtitle: 'Cómo usar la app, privacidad y responsabilidad',
  settingsAboutTitle: 'Acerca de Dora Social',
  settingsAboutSubtitle: 'Versión 1.0 · Institucional y apoyo',
  settingsSignOutAll: 'Desconectar todas las cuentas',
  settingsSignOutAllConfirm: 'Esto desconectará todas tus cuentas conectadas en este dispositivo.',
  settingsSignOutAllBtn: 'Confirmar y salir',

  settingsAutoTranslateTitle: 'Traducir todo el contenido automáticamente',
  settingsAutoTranslateDesc: 'Traduce publicaciones, foros, búsquedas y títulos de videos visibles al idioma de la app.',
  settingsShowSensitiveTitle: 'Mostrar contenido sensible automáticamente',
  settingsShowSensitiveDesc: 'Cuando está desactivado, las fotos y avisos sensibles permanecen difuminados hasta que toques.',
  sensitiveContentTapToView: 'Contenido sensible • Toca para ver',
  sensitiveContentHide: 'Ocultar',
  openExternally: 'Abrir en navegador',
  readerBlockedHint: 'Si este sitio bloquea la vista interna, ábrelo en el navegador externo.',
  translateAction: 'Traducir',
  translatedBadge: 'Traducido',
  translatingLabel: 'Traduciendo...',
  viewOriginal: 'Ver original',
  viewTranslation: 'Ver traducción',
  dontShowAgain: 'No mostrar de nuevo',
  muralShoppingTipText:
    'Consejo: Añade el hashtag #shoppingdora al publicar libros, productos o servicios para que aparezcan en la pestaña Shopping de la Búsqueda.',
  muralShoppingTipLink: 'Más información en la Guía',
  replyingToLabel: 'Respondiendo a',
  searchTabAll: 'Todo',
  searchTabNews: 'Noticias',
  searchTabImages: 'Imágenes',
  searchTabShopping: 'Shopping',
  searchTrendingLabel: 'Tendencias en el Fediverso',
  searchResultsFor: 'Resultados para:',
  searchNoExactPrefix: 'No se encontraron resultados exactos para',
  searchRelatedHeading: 'Resultados relacionados del Fediverso',
  searchReadContent: 'Leer contenido',
  searchShoppingBannerText:
    'La pestaña Shopping cruza tu búsqueda con libros, productos y servicios publicados con #shoppingdora en el Fediverso.',
  searchShoppingBannerLink: 'Más información en la Guía',
  searchShoppingEmptyFor: 'No se encontró ningún artículo con #shoppingdora para',

  aboutVersion: 'Versión 1.0',
  aboutInstitutionalText:
    'La aplicación Dora Social fue idealizada en Brasil por el antropólogo Nino Rhamos con el único objetivo de facilitar el acceso y la integración de cuentas en el Fediverso. Es totalmente gratuita, sin anuncios y sin rastreo de datos.',
  aboutContactLabel: 'Contacto',
  aboutCommunityBtn: 'Comunidad de Sugerencias y Soporte',
  aboutCoffeeBtn: 'Invita un café y ayuda a mantener Dora Social',
};

const DICTIONARIES: Record<AppLanguage, TranslationDict> = {
  'pt-BR': PT_BR,
  en: EN,
  es: ES,
  'zh-CN': ZH_CN,
};

function loadInitialLanguage(): AppLanguage {
  try {
    const saved = window.localStorage.getItem(UI_LANG_STORAGE_KEY);
    if (saved === 'pt-BR' || saved === 'en' || saved === 'es' || saved === 'zh-CN') {
      return saved;
    }
  } catch {
    // Ignore storage access errors
  }
  return 'pt-BR';
}

interface I18nContextValue {
  lang: AppLanguage;
  locale: string;
  setLang: (lang: AppLanguage) => void;
  t: TranslationDict;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'pt-BR',
  locale: 'pt-BR',
  setLang: () => {},
  t: PT_BR,
});

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(() => loadInitialLanguage());

  const setLang = (next: AppLanguage) => {
    setLangState(next);
    try {
      window.localStorage.setItem(UI_LANG_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
  };

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const value = useMemo<I18nContextValue>(
    () => ({
      lang,
      locale: lang === 'en' ? 'en-US' : lang === 'es' ? 'es-ES' : lang,
      setLang,
      t: DICTIONARIES[lang],
    }),
    [lang]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export function LanguageSelector({ compact = false }: { compact?: boolean }) {
  const { lang, setLang } = useI18n();

  if (compact) {
    return (
      <div
        role="group"
        aria-label="Language"
        className="inline-flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1"
      >
        {APP_LANGUAGES.map((opt, idx) => {
          const active = lang === opt.id;
          return (
            <React.Fragment key={opt.id}>
              {idx > 0 && (
                <span
                  aria-hidden="true"
                  className="text-slate-300 dark:text-slate-700 text-[0.75rem] select-none"
                >
                  |
                </span>
              )}
              <button
                type="button"
                onClick={() => setLang(opt.id)}
                className={`px-1 py-0.5 text-[0.8125rem] transition-colors ${
                  active
                    ? 'text-[#16794a] dark:text-[#34D399] font-bold'
                    : 'text-slate-500 dark:text-slate-400 font-medium hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {opt.compactLabel}
              </button>
            </React.Fragment>
          );
        })}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-2">
      {APP_LANGUAGES.map((opt) => {
        const active = lang === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => setLang(opt.id)}
            className={`py-2.5 px-2 rounded-xl border text-[0.8125rem] font-semibold flex flex-col items-center justify-center gap-1 text-center transition-colors ${
              active
                ? 'bg-[#EBF7F1] dark:bg-[#16794a]/25 border-[#16794a] dark:border-[#34D399] text-[#115E39] dark:text-[#86EFAC]'
                : 'bg-[#F8FAFC] dark:bg-[#10171E] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <span className="leading-tight">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
