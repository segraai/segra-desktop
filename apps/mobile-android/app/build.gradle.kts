plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "ai.segra.mobile"
    compileSdk = 35
    defaultConfig {
        applicationId = "ai.segra.mobile"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1"
    }
    // Release signing is only wired when SEGRA_ANDROID_KEYSTORE is set; otherwise release stays unsigned.
    val releaseKeystore = System.getenv("SEGRA_ANDROID_KEYSTORE")
    if (releaseKeystore != null) {
        signingConfigs {
            create("release") {
                storeFile = file(releaseKeystore)
                storePassword = System.getenv("SEGRA_ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("SEGRA_ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("SEGRA_ANDROID_KEY_PASSWORD")
            }
        }
    }
    buildTypes {
        release {
            if (releaseKeystore != null) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
}
