// TRLIVE_COMPILE_SDK: tüm eklentileri (file_picker vb.) compileSdk 36 ile derle. Eski eklentiler android-34 ile derlenir;
// flutter_plugin_android_lifecycle ise 36 ister ve "checkReleaseAarMetadata" hatası verir.
subprojects {
    val trliveFix: Project.() -> Unit = {
        extensions.findByName("android")?.withGroovyBuilder { "compileSdkVersion"(36) }
    }
    if (state.executed) trliveFix() else afterEvaluate { trliveFix() }
}

allprojects {
    repositories {
        google()
        mavenCentral()
    }
}

val newBuildDir: Directory =
    rootProject.layout.buildDirectory
        .dir("../../build")
        .get()
rootProject.layout.buildDirectory.value(newBuildDir)

subprojects {
    val newSubprojectBuildDir: Directory = newBuildDir.dir(project.name)
    project.layout.buildDirectory.value(newSubprojectBuildDir)
}
subprojects {
    project.evaluationDependsOn(":app")
}

tasks.register<Delete>("clean") {
    delete(rootProject.layout.buildDirectory)
}
