plugins {
    id("com.android.application")
}

android {
    namespace = "tech.conexaoatacadista.coletor"
    compileSdk = 36

    defaultConfig {
        applicationId = "tech.conexaoatacadista.coletor"
        // Android 7.0: cobre os coletores mais antigos ainda em uso.
        minSdk = 24
        targetSdk = 36
        versionCode = 5
        versionName = "1.4"
    }

    // Dois canais do mesmo app:
    //   direto = instalado por fora da loja; atualiza-se sozinho pelo servidor do sistema (publicar.ps1).
    //   loja   = enviado à Play Console; quem atualiza é a Play Store (publicar-loja.ps1).
    flavorDimensions += "canal"
    productFlavors {
        create("direto") { dimension = "canal" }
        create("loja") { dimension = "canal" }
    }

    // Chave de envio da loja: fica fora do repositório; o caminho e a senha vêm do publicar-loja.ps1.
    val chaveDaLoja = System.getenv("COLETOR_LOJA_CHAVE")
    val senhaDaLoja = System.getenv("COLETOR_LOJA_SENHA")
    if (!chaveDaLoja.isNullOrBlank() && !senhaDaLoja.isNullOrBlank()) {
        signingConfigs {
            create("envio") {
                storeFile = file(chaveDaLoja)
                storePassword = senhaDaLoja
                keyAlias = "envio"
                keyPassword = senhaDaLoja
            }
        }
    }
    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("envio")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}