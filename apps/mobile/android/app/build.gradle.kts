import java.util.Properties

plugins {
    id("com.android.application")
    id("kotlin-android")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Release signing comes from android/key.properties (gitignored), or from the
// ANDROID_KEYSTORE_PATH / ANDROID_KEYSTORE_PASSWORD / ANDROID_KEY_ALIAS /
// ANDROID_KEY_PASSWORD environment variables in CI. Without either, release
// builds fall back to the debug key so local `flutter run --release` works;
// such an APK must never be uploaded to Play.
val keystoreProperties = Properties().apply {
    val file = rootProject.file("key.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}

fun signingValue(propKey: String, envKey: String): String? =
    keystoreProperties.getProperty(propKey) ?: System.getenv(envKey)

val releaseStoreFile = signingValue("storeFile", "ANDROID_KEYSTORE_PATH")
val hasReleaseSigning = releaseStoreFile != null

android {
    namespace = "com.budgetplanner.budget_mobile"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
        // flutter_local_notifications needs java.time on older Android versions
        isCoreLibraryDesugaringEnabled = true
    }

    kotlinOptions {
        jvmTarget = JavaVersion.VERSION_11.toString()
    }

    androidResources {
        noCompress.addAll(listOf("bin", "json"))
    }

    defaultConfig {
        applicationId = "com.budgetplanner.budget_mobile"
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    // SMS capture (docs/SMS_EMAIL_CAPTURE_PLAN.md, section 3b). Same applicationId:
    // `sms` is the side-loaded build with the SMS receiver and permissions
    // (src/sms); `nosms` has neither, ready for a Play release. pubspec.yaml's
    // default-flavor makes plain `flutter run` / `flutter build apk` use `sms`.
    flavorDimensions += "capture"
    productFlavors {
        create("sms") { dimension = "capture" }
        create("nosms") { dimension = "capture" }
    }

    // The bank sender list lives with the server parser; the APK carries a copy.
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/captureAssets"))

    testOptions {
        unitTests.isReturnDefaultValues = true
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(releaseStoreFile!!)
                storePassword = signingValue("storePassword", "ANDROID_KEYSTORE_PASSWORD")
                keyAlias = signingValue("keyAlias", "ANDROID_KEY_ALIAS")
                keyPassword = signingValue("keyPassword", "ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            signingConfig = if (hasReleaseSigning) {
                signingConfigs.getByName("release")
            } else {
                logger.warn("No release keystore configured: signing the release build with the debug key.")
                signingConfigs.getByName("debug")
            }
        }
    }
}

// One source of truth for bank senders: apps/server/src/capture/senders.json.
val copyCaptureSenders by tasks.registering(Copy::class) {
    from(rootProject.file("../../server/src/capture/senders.json"))
    into(layout.buildDirectory.dir("generated/captureAssets/capture"))
}
tasks.named("preBuild") { dependsOn(copyCaptureSenders) }

dependencies {
    // SMS capture: background sends to the server (capture/CaptureSendWorker.kt)
    implementation("androidx.work:work-runtime:2.10.1")
    implementation("androidx.core:core:1.13.1")
    // Scan and pay: Google's code scanner, run by Play services (UpiPay.kt)
    implementation("com.google.android.gms:play-services-code-scanner:16.1.0")
    // Kotlin parser vs the server corpus (src/test, AlertParserTest)
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}

flutter {
    source = "../.."
}

dependencies {
    // AppCompat themes (res/values*/styles.xml): local_auth's BiometricPrompt
    // crashes on Android 8 and below without them.
    implementation("androidx.appcompat:appcompat:1.7.0")
    // java.time for flutter_local_notifications' scheduled notifications on older Android
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")
}
